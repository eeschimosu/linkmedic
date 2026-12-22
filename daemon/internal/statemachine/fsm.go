package statemachine

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/eeschimosu/linkmedic/daemon/internal/config"
	"github.com/eeschimosu/linkmedic/daemon/internal/plug"
	"github.com/eeschimosu/linkmedic/daemon/internal/probe"
)

// State represents the explicit watchdog operating state.
type State string

const (
	StateHealthy        State = "HEALTHY"
	StateDegraded       State = "DEGRADED"
	StateSilentFreeze   State = "SILENT_FREEZE"
	StateCyclingPlug    State = "CYCLING_PLUG"
	StateRecovering     State = "RECOVERING"
	StateCooldownLocked State = "COOLDOWN_LOCKED"
	StateCircuitOpen    State = "CIRCUIT_OPEN"
)

// ActionType describes what the FSM decided on a given tick.
type ActionType string

const (
	ActionNone              ActionType = "NONE"
	ActionAlertFreeze       ActionType = "ALERT_SILENT_FREEZE"
	ActionCycleExecuted     ActionType = "CYCLE_EXECUTED"
	ActionCycleSuppressed   ActionType = "CYCLE_SUPPRESSED"
	ActionPlugUnreachable   ActionType = "PLUG_UNREACHABLE_RETRY_PRESERVED"
	ActionCircuitTripped    ActionType = "CIRCUIT_BREAKER_TRIPPED"
	ActionRecovered         ActionType = "RECOVERED"
)

// OutageEvent captures a forensic outage or recovery milestone for the ledger.
type OutageEvent struct {
	ID                 string    `json:"id"`
	StartedAt          time.Time `json:"started_at"`
	RecoveredAt        *time.Time `json:"recovered_at,omitempty"`
	DurationSeconds    int64     `json:"duration_seconds"`
	Kind               string    `json:"kind"` // "silent_bridge_freeze", "primary_drop", "upstream_outage", "manual_cycle"
	CarrierStayedUp    bool      `json:"carrier_stayed_up"`
	DNSStayedGreen     bool      `json:"dns_stayed_green"`
	BackupHeldTraffic  bool      `json:"backup_held_traffic"`
	BackupLabel        string    `json:"backup_label"`
	PlugCycled         bool      `json:"plug_cycled"`
	PlugDriver         string    `json:"plug_driver,omitempty"`
	PlugDryRun         bool      `json:"plug_dry_run,omitempty"`
	RecoveryNote       string    `json:"recovery_note"`
}

// Decision is returned by every Evaluate() or ManualCycle() call.
type Decision struct {
	Timestamp     time.Time        `json:"timestamp"`
	PreviousState State            `json:"previous_state"`
	State         State            `json:"state"`
	Action        ActionType       `json:"action"`
	Reason        string           `json:"reason"`
	CycleResult   *plug.CycleResult `json:"cycle_result,omitempty"`
	ClosedOutage  *OutageEvent     `json:"closed_outage,omitempty"`
}

// StatusView exposes complete real-time telemetry for the Apple app and CLI.
type StatusView struct {
	State               State          `json:"state"`
	ConsecutiveFailures int            `json:"consecutive_failures"`
	StuckThreshold      int            `json:"stuck_threshold"`
	CyclesInLast24h     int            `json:"cycles_in_last_24h"`
	MaxCyclesPer24h     int            `json:"max_cycles_per_24h"`
	CooldownRemainingS  int64          `json:"cooldown_remaining_s"`
	BootGraceRemainingS int64          `json:"boot_grace_remaining_s"`
	LastCycleAt         *time.Time     `json:"last_cycle_at,omitempty"`
	ActiveOutage        *OutageEvent   `json:"active_outage,omitempty"`
	LastSnapshot        probe.Snapshot `json:"last_snapshot"`
	Armed               bool           `json:"armed"`
	DryRun              bool           `json:"dry_run"`
	PlugUnreachableWarn bool           `json:"plug_unreachable_warn"`
}

// Machine implements the anti-boot-loop hysteresis FSM.
type Machine struct {
	mu sync.Mutex

	rules     config.HysteresisRules
	isp       config.ISPConfig
	armed     bool
	dryRun    bool
	driver    plug.Driver
	now       func() time.Time

	state                State
	consecutiveFailures  int
	backupActiveSince    *time.Time
	lastCycleAt          *time.Time
	lastManualCycleAt    *time.Time
	bootGraceUntil       *time.Time
	cycleHistory         []time.Time // timestamps of committed cycles (excludes pre-send failures)
	activeOutage         *OutageEvent
	lastSnapshot         probe.Snapshot
	plugUnreachableAlert bool
	outageSeq            int
	onCycleRecorded      func(timestamps []time.Time)
}

func New(rules config.HysteresisRules, isp config.ISPConfig, driver plug.Driver, armed, dryRun bool, clock func() time.Time) *Machine {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &Machine{
		rules:  rules,
		isp:    isp,
		armed:  armed,
		dryRun: dryRun,
		driver: driver,
		now:    clock,
		state:  StateHealthy,
	}
}

// SetCyclePersistHook registers a callback invoked with the pruned 24h cycle timestamps
// every time a smart-plug cycle is committed, so restarts preserve anti-boot-loop state.
func (m *Machine) SetCyclePersistHook(fn func(timestamps []time.Time)) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.onCycleRecorded = fn
}

// RestoreCycleHistory hydrates committed cycle timestamps from durable disk state on startup
// so restarting linkmedicd never resets cooldown or 24-hour circuit-breaker protections.
func (m *Machine) RestoreCycleHistory(timestamps []time.Time) {
	m.mu.Lock()
	defer m.mu.Unlock()
	now := m.now()
	cutoff := now.Add(-24 * time.Hour)
	var restored []time.Time
	var latest time.Time
	for _, ts := range timestamps {
		if ts.After(cutoff) && !ts.After(now.Add(5*time.Minute)) {
			restored = append(restored, ts)
			if ts.After(latest) {
				latest = ts
			}
		}
	}
	m.cycleHistory = restored
	if !latest.IsZero() {
		t := latest
		m.lastCycleAt = &t
		if len(m.cycleHistory) >= m.rules.MaxCyclesPer24h {
			m.state = StateCircuitOpen
		} else if m.inCooldownLocked(now) {
			m.state = StateCooldownLocked
		}
	}
}

func (m *Machine) SetArmed(armed bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.armed = armed
}

func (m *Machine) Status() StatusView {
	m.mu.Lock()
	defer m.mu.Unlock()
	now := m.now()
	m.pruneHistoryLocked(now)

	var cooldownRem int64
	if m.lastCycleAt != nil {
		rem := m.lastCycleAt.Add(m.rules.CycleCooldown()).Sub(now)
		if rem > 0 {
			cooldownRem = int64(rem.Seconds())
		}
	}
	var bootRem int64
	if m.bootGraceUntil != nil {
		rem := m.bootGraceUntil.Sub(now)
		if rem > 0 {
			bootRem = int64(rem.Seconds())
		}
	}

	var activeCopy *OutageEvent
	if m.activeOutage != nil {
		c := *m.activeOutage
		c.DurationSeconds = int64(now.Sub(c.StartedAt).Seconds())
		activeCopy = &c
	}

	return StatusView{
		State:               m.state,
		ConsecutiveFailures: m.consecutiveFailures,
		StuckThreshold:      m.rules.StuckThreshold,
		CyclesInLast24h:     len(m.cycleHistory),
		MaxCyclesPer24h:     m.rules.MaxCyclesPer24h,
		CooldownRemainingS:  cooldownRem,
		BootGraceRemainingS: bootRem,
		LastCycleAt:         m.lastCycleAt,
		ActiveOutage:        activeCopy,
		LastSnapshot:        m.lastSnapshot,
		Armed:               m.armed,
		DryRun:              m.dryRun,
		PlugUnreachableWarn: m.plugUnreachableAlert,
	}
}

// Evaluate processes one probe snapshot and executes any permitted state transitions.
func (m *Machine) Evaluate(ctx context.Context, snap probe.Snapshot) Decision {
	m.mu.Lock()
	defer m.mu.Unlock()

	now := m.now()
	if snap.Timestamp.IsZero() {
		snap.Timestamp = now
	}
	m.lastSnapshot = snap
	m.pruneHistoryLocked(now)
	prev := m.state

	// Track backup WAN duration for hold-down coordination (never collide with UniFi 600s SLA).
	if snap.ActiveWAN == "backup" {
		if m.backupActiveSince == nil {
			t := now
			m.backupActiveSince = &t
		}
	} else {
		m.backupActiveSince = nil
	}

	// 1. Primary WAN TCP+TLS healthy!
	if snap.TCPHealthy && snap.ActiveWAN == "primary" {
		m.consecutiveFailures = 0
		m.plugUnreachableAlert = false

		// Are we still inside cooldown after a recent cycle?
		nextState := StateHealthy
		if m.inCooldownLocked(now) {
			nextState = StateCooldownLocked
		}
		if len(m.cycleHistory) >= m.rules.MaxCyclesPer24h {
			nextState = StateCircuitOpen
		}

		var closed *OutageEvent
		action := ActionNone
		reason := "Primary WAN TCP/TLS verified healthy"
		if m.activeOutage != nil {
			t := now
			m.activeOutage.RecoveredAt = &t
			m.activeOutage.DurationSeconds = int64(now.Sub(m.activeOutage.StartedAt).Seconds())
			if m.activeOutage.PlugCycled {
				m.activeOutage.RecoveryNote = "Primary TCP/TLS restored after guarded smart-plug power cycle"
			} else {
				m.activeOutage.RecoveryNote = "Primary TCP/TLS self-recovered"
			}
			c := *m.activeOutage
			closed = &c
			m.activeOutage = nil
			m.bootGraceUntil = nil
			action = ActionRecovered
			reason = fmt.Sprintf("Primary WAN recovered after %ds", c.DurationSeconds)
		}
		m.state = nextState
		return Decision{
			Timestamp:     now,
			PreviousState: prev,
			State:         m.state,
			Action:        action,
			Reason:        reason,
			ClosedOutage:  closed,
		}
	}

	// 2. Primary WAN is unhealthy or traffic is stuck on backup.
	if m.activeOutage == nil {
		m.outageSeq++
		kind := "primary_drop"
		if snap.SilentFreezeDetected() {
			kind = "silent_bridge_freeze"
		}
		m.activeOutage = &OutageEvent{
			ID:                fmt.Sprintf("OUT-%s-%03d", now.Format("20060102-150405"), m.outageSeq),
			StartedAt:         now,
			Kind:              kind,
			CarrierStayedUp:   snap.PrimaryCarrierUp,
			DNSStayedGreen:    snap.PrimaryDNSOK,
			BackupHeldTraffic: snap.BackupHealthy,
			BackupLabel:       m.isp.BackupLabel,
		}
	} else {
		// Preserve peak forensic evidence during the outage
		if snap.PrimaryCarrierUp && !snap.TCPHealthy {
			m.activeOutage.CarrierStayedUp = true
			m.activeOutage.Kind = "silent_bridge_freeze"
		}
		if snap.PrimaryDNSOK {
			m.activeOutage.DNSStayedGreen = true
		}
		if snap.BackupHealthy {
			m.activeOutage.BackupHeldTraffic = true
		}
	}

	// 2a. If modem is currently inside post-cycle boot grace window, wait patiently.
	if m.bootGraceUntil != nil && now.Before(*m.bootGraceUntil) {
		m.state = StateRecovering
		rem := int64(m.bootGraceUntil.Sub(now).Seconds())
		return Decision{
			Timestamp:     now,
			PreviousState: prev,
			State:         m.state,
			Action:        ActionNone,
			Reason:        fmt.Sprintf("Modem reboot grace window active (%ds remaining); %s holding traffic", rem, m.isp.BackupLabel),
		}
	}
	m.bootGraceUntil = nil

	// 2b. If router already failed over to backup WAN (e.g. benign DNS failover), wait BackupHoldDown.
	if snap.ActiveWAN == "backup" && m.backupActiveSince != nil {
		elapsed := now.Sub(*m.backupActiveSince)
		if elapsed < m.rules.BackupHoldDown() {
			m.state = StateDegraded
			rem := int64((m.rules.BackupHoldDown() - elapsed).Seconds())
			return Decision{
				Timestamp:     now,
				PreviousState: prev,
				State:         m.state,
				Action:        ActionCycleSuppressed,
				Reason:        fmt.Sprintf("Backup WAN (%s) active; waiting backup hold-down (%ds left) to avoid colliding with router WAN SLA", m.isp.BackupLabel, rem),
			}
		}
	}

	// 2c. Increment consecutive failure counter until StuckThreshold is reached.
	m.consecutiveFailures++
	if m.consecutiveFailures < m.rules.StuckThreshold {
		m.state = StateDegraded
		return Decision{
			Timestamp:     now,
			PreviousState: prev,
			State:         m.state,
			Action:        ActionNone,
			Reason:        fmt.Sprintf("Consecutive probe failure %d/%d (carrier_up=%v, dns_ok=%v)", m.consecutiveFailures, m.rules.StuckThreshold, snap.PrimaryCarrierUp, snap.PrimaryDNSOK),
		}
	}

	// Threshold reached: confirmed silent freeze or persistent primary failure!
	m.state = StateSilentFreeze

	// 3. Enforce hard 24h circuit breaker (anti-boot-loop invariant #1).
	if len(m.cycleHistory) >= m.rules.MaxCyclesPer24h {
		m.state = StateCircuitOpen
		return Decision{
			Timestamp:     now,
			PreviousState: prev,
			State:         m.state,
			Action:        ActionCircuitTripped,
			Reason:        fmt.Sprintf("Circuit breaker OPEN: reached %d/%d smart-plug cycles in 24h; escalate to %s with outage dossier", len(m.cycleHistory), m.rules.MaxCyclesPer24h, m.isp.Provider),
		}
	}

	// 4. Enforce hard per-cycle cooldown (anti-boot-loop invariant #2).
	if m.inCooldownLocked(now) {
		m.state = StateCooldownLocked
		rem := int64(m.lastCycleAt.Add(m.rules.CycleCooldown()).Sub(now).Seconds())
		return Decision{
			Timestamp:     now,
			PreviousState: prev,
			State:         m.state,
			Action:        ActionCycleSuppressed,
			Reason:        fmt.Sprintf("Anti-boot-loop cooldown active (%ds remaining); skipping automatic power cycle", rem),
		}
	}

	// 5. Require explicit arming before automatic live cycling.
	if !m.armed && !m.dryRun {
		return Decision{
			Timestamp:     now,
			PreviousState: prev,
			State:         m.state,
			Action:        ActionAlertFreeze,
			Reason:        "Silent freeze confirmed, but auto-cycle relay is DISARMED; manual confirmation required",
		}
	}

	// 6. Execute smart-plug power cycle!
	return m.executeCycleLocked(ctx, now, prev, "Automatic recovery for confirmed silent bridge-mode freeze", false)
}

// ManualCycle allows an operator to trigger a guarded power cycle from the Apple app or CLI.
// It still enforces confirmation, minimum manual gap, and 24h circuit breaker!
func (m *Machine) ManualCycle(ctx context.Context, confirm bool, reason string) (Decision, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	now := m.now()
	m.pruneHistoryLocked(now)
	prev := m.state

	if !confirm {
		return Decision{}, errors.New("manual cycle rejected: confirm=true is required")
	}
	if m.bootGraceUntil != nil && now.Before(*m.bootGraceUntil) {
		rem := int64(m.bootGraceUntil.Sub(now).Seconds())
		return Decision{}, fmt.Errorf("manual cycle blocked: modem is already rebooting (%ds grace remaining)", rem)
	}
	if m.lastManualCycleAt != nil && now.Sub(*m.lastManualCycleAt) < m.rules.ManualMinGap() {
		rem := int64((m.rules.ManualMinGap() - now.Sub(*m.lastManualCycleAt)).Seconds())
		return Decision{}, fmt.Errorf("manual cycle rate-limited: wait %ds before another manual cycle", rem)
	}
	if len(m.cycleHistory) >= m.rules.MaxCyclesPer24h {
		m.state = StateCircuitOpen
		return Decision{}, fmt.Errorf("manual cycle blocked: 24h circuit breaker open (%d/%d cycles)", len(m.cycleHistory), m.rules.MaxCyclesPer24h)
	}

	if m.activeOutage == nil {
		m.outageSeq++
		m.activeOutage = &OutageEvent{
			ID:                fmt.Sprintf("OUT-%s-%03d", now.Format("20060102-150405"), m.outageSeq),
			StartedAt:         now,
			Kind:              "manual_cycle",
			CarrierStayedUp:   m.lastSnapshot.PrimaryCarrierUp,
			DNSStayedGreen:    m.lastSnapshot.PrimaryDNSOK,
			BackupHeldTraffic: m.lastSnapshot.BackupHealthy,
			BackupLabel:       m.isp.BackupLabel,
		}
	}
	if reason == "" {
		reason = "Guarded manual modem cycle requested by operator"
	}
	dec := m.executeCycleLocked(ctx, now, prev, reason, true)
	return dec, nil
}

func (m *Machine) executeCycleLocked(ctx context.Context, now time.Time, prev State, reason string, manual bool) Decision {
	m.state = StateCyclingPlug

	res, err := m.driver.Cycle(ctx, m.rules.PlugOffDuration())
	if err != nil {
		// Pre-send connect failure guard: NEVER burn cooldown or 24h budget if plug was unreachable!
		if plug.IsPreSendUnreachable(err) {
			m.state = StateSilentFreeze
			m.plugUnreachableAlert = true
			return Decision{
				Timestamp:     now,
				PreviousState: prev,
				State:         m.state,
				Action:        ActionPlugUnreachable,
				Reason:        fmt.Sprintf("Smart plug unreachable before send (%v); cooldown & 24h retry budget preserved", err),
			}
		}
		// Post-send uncertain error: conservatively record cycle so we cannot boot-loop!
		m.recordCycleLocked(now, manual, nil)
		m.state = StateRecovering
		return Decision{
			Timestamp:     now,
			PreviousState: prev,
			State:         m.state,
			Action:        ActionCycleExecuted,
			Reason:        fmt.Sprintf("Post-send plug error (%v); conservatively entered cooldown & boot grace to prevent boot-loop", err),
		}
	}

	m.plugUnreachableAlert = false
	m.recordCycleLocked(now, manual, &res)
	m.state = StateRecovering
	return Decision{
		Timestamp:     now,
		PreviousState: prev,
		State:         m.state,
		Action:        ActionCycleExecuted,
		Reason:        fmt.Sprintf("%s: %s", reason, res.Message),
		CycleResult:   &res,
	}
}

func (m *Machine) recordCycleLocked(now time.Time, manual bool, res *plug.CycleResult) {
	t := now
	m.lastCycleAt = &t
	if manual {
		tm := now
		m.lastManualCycleAt = &tm
	}
	grace := now.Add(m.rules.ModemBootGrace())
	m.bootGraceUntil = &grace
	m.cycleHistory = append(m.cycleHistory, now)
	m.consecutiveFailures = 0

	if m.activeOutage != nil {
		m.activeOutage.PlugCycled = true
		if res != nil {
			m.activeOutage.PlugDriver = res.Driver
			m.activeOutage.PlugDryRun = res.DryRun
		}
	}

	if m.onCycleRecorded != nil {
		snapshot := append([]time.Time(nil), m.cycleHistory...)
		m.onCycleRecorded(snapshot)
	}
}

func (m *Machine) inCooldownLocked(now time.Time) bool {
	if m.lastCycleAt == nil {
		return false
	}
	return now.Sub(*m.lastCycleAt) < m.rules.CycleCooldown()
}

func (m *Machine) pruneHistoryLocked(now time.Time) {
	cutoff := now.Add(-24 * time.Hour)
	kept := m.cycleHistory[:0]
	for _, ts := range m.cycleHistory {
		if ts.After(cutoff) {
			kept = append(kept, ts)
		}
	}
	m.cycleHistory = kept
}
