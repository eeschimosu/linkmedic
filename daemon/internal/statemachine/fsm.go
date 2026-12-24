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
	ActionNone            ActionType = "NONE"
	ActionAlertFreeze     ActionType = "ALERT_SILENT_FREEZE"
	ActionCycleExecuted   ActionType = "CYCLE_EXECUTED"
	ActionCycleSuppressed ActionType = "CYCLE_SUPPRESSED"
	ActionPlugUnreachable ActionType = "PLUG_UNREACHABLE_RETRY_PRESERVED"
	ActionPlugRejected    ActionType = "PLUG_REJECTED"
	ActionCircuitTripped  ActionType = "CIRCUIT_BREAKER_TRIPPED"
	ActionRecovered       ActionType = "RECOVERED"
)

// CycleState captures durable anti-boot-loop state persisted across daemon restarts.
type CycleState struct {
	Timestamps        []time.Time `json:"timestamps"`
	LastManualCycleAt *time.Time  `json:"last_manual_cycle_at,omitempty"`
	BootGraceUntil    *time.Time  `json:"boot_grace_until,omitempty"`
	OnOwed            bool        `json:"on_owed,omitempty"`
}

// OutageEvent captures a forensic outage or recovery milestone for the ledger.
type OutageEvent struct {
	ID                string     `json:"id"`
	StartedAt         time.Time  `json:"started_at"`
	RecoveredAt       *time.Time `json:"recovered_at,omitempty"`
	DurationSeconds   int64      `json:"duration_seconds"`
	Kind              string     `json:"kind"` // "silent_bridge_freeze", "primary_drop", "upstream_outage", "manual_cycle"
	CarrierMeasured   bool       `json:"carrier_measured,omitempty"`
	CarrierStayedUp   bool       `json:"carrier_stayed_up"`
	DNSStayedGreen    bool       `json:"dns_stayed_green"`
	BackupHeldTraffic bool       `json:"backup_held_traffic"`
	BackupLabel       string     `json:"backup_label"`
	PlugCycled        bool       `json:"plug_cycled"`
	PlugDriver        string     `json:"plug_driver,omitempty"`
	PlugDryRun        bool       `json:"plug_dry_run,omitempty"`
	RecoveryNote      string     `json:"recovery_note"`
}

// Decision is returned by every Evaluate() or ManualCycle() call.
type Decision struct {
	Timestamp     time.Time         `json:"timestamp"`
	PreviousState State             `json:"previous_state"`
	State         State             `json:"state"`
	Action        ActionType        `json:"action"`
	Reason        string            `json:"reason"`
	CycleResult   *plug.CycleResult `json:"cycle_result,omitempty"`
	ClosedOutage  *OutageEvent      `json:"closed_outage,omitempty"`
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

	rules  config.HysteresisRules
	isp    config.ISPConfig
	armed  bool
	dryRun bool
	driver plug.Driver
	now    func() time.Time

	state                State
	cycleInFlight        bool
	consecutiveFailures  int
	backupActiveSince    *time.Time
	lastCycleAt          *time.Time
	lastManualCycleAt    *time.Time
	bootGraceUntil       *time.Time
	cycleHistory         []time.Time // timestamps of committed cycles (excludes pre-send failures & rejections)
	activeOutage         *OutageEvent
	lastSnapshot         probe.Snapshot
	plugUnreachableAlert bool
	outageSeq            int
	onCycleRecorded      func(timestamps []time.Time)
	onStatePersist       func(state CycleState) error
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
// every time a smart-plug cycle is committed.
func (m *Machine) SetCyclePersistHook(fn func(timestamps []time.Time)) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.onCycleRecorded = fn
}

// SetStatePersistHook registers a durable persistence callback invoked BEFORE and AFTER
// live smart-plug cuts. If persisting intent fails in live mode, the cut is aborted safely.
func (m *Machine) SetStatePersistHook(fn func(state CycleState) error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.onStatePersist = fn
}

// RestoreCycleHistory hydrates committed cycle timestamps from durable disk state on startup.
func (m *Machine) RestoreCycleHistory(timestamps []time.Time) {
	m.RestoreCycleState(CycleState{Timestamps: timestamps})
}

// RestoreCycleState hydrates committed cycle timestamps, manual gap, and boot grace on startup.
// Future timestamps (e.g. unsynced boot clock) fail CLOSED and keep cooldown active rather than
// silently wiping history.
func (m *Machine) RestoreCycleState(cs CycleState) {
	m.mu.Lock()
	defer m.mu.Unlock()
	now := m.now()
	cutoff := now.Add(-24 * time.Hour)
	var restored []time.Time
	var latest time.Time
	for _, ts := range cs.Timestamps {
		// Keep anything within the last 24h OR in the future (fail-closed on clock rollback).
		if ts.After(cutoff) {
			restored = append(restored, ts)
			if ts.After(latest) {
				latest = ts
			}
		}
	}
	m.cycleHistory = restored
	if cs.LastManualCycleAt != nil {
		t := *cs.LastManualCycleAt
		m.lastManualCycleAt = &t
	}
	if cs.BootGraceUntil != nil && cs.BootGraceUntil.After(now) {
		t := *cs.BootGraceUntil
		m.bootGraceUntil = &t
	}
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
		if m.lastCycleAt.After(now) {
			// Fail-closed on unsynced boot clock: treat full cooldown as remaining.
			cooldownRem = int64(m.rules.CycleCooldown().Seconds())
		} else if rem := m.lastCycleAt.Add(m.rules.CycleCooldown()).Sub(now); rem > 0 {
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

	now := m.now()
	if snap.Timestamp.IsZero() {
		snap.Timestamp = now
	}
	m.lastSnapshot = snap
	m.pruneHistoryLocked(now)
	prev := m.state

	if m.cycleInFlight {
		m.mu.Unlock()
		return Decision{
			Timestamp:     now,
			PreviousState: prev,
			State:         StateCyclingPlug,
			Action:        ActionNone,
			Reason:        "Smart-plug power cycle already in progress",
		}
	}

	// Unknown WAN telemetry (e.g. UniFi gateway unreachable / rebooting): fail safe, never auto-cycle.
	if snap.ActiveWAN == "unknown" {
		m.backupActiveSince = nil
		m.state = StateDegraded
		m.mu.Unlock()
		return Decision{
			Timestamp:     now,
			PreviousState: prev,
			State:         StateDegraded,
			Action:        ActionCycleSuppressed,
			Reason:        "Gateway telemetry unreachable (active_wan=unknown); suppressing automatic cycle",
		}
	}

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
				if m.activeOutage.PlugDryRun {
					m.activeOutage.RecoveryNote = "[DRY-RUN] Primary TCP/TLS recovered (no physical smart plug switched)"
				} else {
					m.activeOutage.RecoveryNote = "Primary TCP/TLS restored after guarded smart-plug power cycle"
				}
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
		m.mu.Unlock()
		return Decision{
			Timestamp:     now,
			PreviousState: prev,
			State:         nextState,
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
			CarrierMeasured:   snap.PrimaryCarrierKnown || snap.PrimaryCarrierUp,
			CarrierStayedUp:   snap.PrimaryCarrierUp,
			DNSStayedGreen:    snap.PrimaryDNSOK,
			BackupHeldTraffic: snap.BackupHealthy,
			BackupLabel:       m.isp.BackupLabel,
		}
	} else {
		// Never reclassify an explicit operator manual cycle as an ISP freeze.
		if m.activeOutage.Kind != "manual_cycle" {
			if snap.PrimaryCarrierKnown && !snap.PrimaryCarrierUp {
				m.activeOutage.CarrierStayedUp = false
			} else if snap.PrimaryCarrierUp && !snap.TCPHealthy && m.activeOutage.CarrierStayedUp {
				m.activeOutage.Kind = "silent_bridge_freeze"
			}
		}
		if !snap.PrimaryDNSOK {
			m.activeOutage.DNSStayedGreen = false
		}
		if snap.BackupHealthy {
			m.activeOutage.BackupHeldTraffic = true
		}
	}

	// 2a. If modem is currently inside post-cycle boot grace window, wait patiently.
	if m.bootGraceUntil != nil && now.Before(*m.bootGraceUntil) {
		m.state = StateRecovering
		rem := int64(m.bootGraceUntil.Sub(now).Seconds())
		m.mu.Unlock()
		return Decision{
			Timestamp:     now,
			PreviousState: prev,
			State:         StateRecovering,
			Action:        ActionNone,
			Reason:        fmt.Sprintf("Modem reboot grace window active (%ds remaining); %s holding traffic", rem, m.isp.BackupLabel),
		}
	}
	m.bootGraceUntil = nil

	// 2b. If router already failed over to backup WAN (e.g. benign DNS failover), wait BackupHoldDown.
	if snap.ActiveWAN == "backup" {
		if m.backupActiveSince != nil {
			elapsed := now.Sub(*m.backupActiveSince)
			if elapsed < m.rules.BackupHoldDown() {
				m.state = StateDegraded
				rem := int64((m.rules.BackupHoldDown() - elapsed).Seconds())
				m.mu.Unlock()
				return Decision{
					Timestamp:     now,
					PreviousState: prev,
					State:         StateDegraded,
					Action:        ActionCycleSuppressed,
					Reason:        fmt.Sprintf("Backup WAN (%s) active; waiting backup hold-down (%ds left) to avoid colliding with router WAN SLA", m.isp.BackupLabel, rem),
				}
			}
		}
		// If TCP is healthy while on backup (e.g. gateway failed over cleanly and traffic flows),
		// only proceed to cycle if primary is actually reported down / frozen.
		if snap.TCPHealthy && snap.PrimaryCarrierUp {
			m.state = StateDegraded
			m.mu.Unlock()
			return Decision{
				Timestamp:     now,
				PreviousState: prev,
				State:         StateDegraded,
				Action:        ActionCycleSuppressed,
				Reason:        "Backup WAN carrying healthy TCP/TLS traffic with primary carrier up; holding automatic cycle",
			}
		}
	}

	// 2c. Increment consecutive failure counter until StuckThreshold is reached.
	m.consecutiveFailures++
	if m.consecutiveFailures < m.rules.StuckThreshold {
		m.state = StateDegraded
		cf := m.consecutiveFailures
		st := m.rules.StuckThreshold
		m.mu.Unlock()
		return Decision{
			Timestamp:     now,
			PreviousState: prev,
			State:         StateDegraded,
			Action:        ActionNone,
			Reason:        fmt.Sprintf("Consecutive probe failure %d/%d (carrier_up=%v, dns_ok=%v)", cf, st, snap.PrimaryCarrierUp, snap.PrimaryDNSOK),
		}
	}

	// Threshold reached: confirmed silent freeze or persistent primary failure!
	m.state = StateSilentFreeze

	// 3. Enforce hard 24h circuit breaker (anti-boot-loop invariant #1).
	if len(m.cycleHistory) >= m.rules.MaxCyclesPer24h {
		m.state = StateCircuitOpen
		used := len(m.cycleHistory)
		maxC := m.rules.MaxCyclesPer24h
		provider := m.isp.Provider
		if provider == "" {
			provider = "your ISP"
		}
		m.mu.Unlock()
		return Decision{
			Timestamp:     now,
			PreviousState: prev,
			State:         StateCircuitOpen,
			Action:        ActionCircuitTripped,
			Reason:        fmt.Sprintf("Circuit breaker OPEN: reached %d/%d smart-plug cycles in 24h; escalate to %s with outage dossier", used, maxC, provider),
		}
	}

	// 4. Enforce hard per-cycle cooldown (anti-boot-loop invariant #2).
	if m.inCooldownLocked(now) {
		m.state = StateCooldownLocked
		rem := int64(m.rules.CycleCooldown().Seconds())
		if !m.lastCycleAt.After(now) {
			rem = int64(m.lastCycleAt.Add(m.rules.CycleCooldown()).Sub(now).Seconds())
		}
		m.mu.Unlock()
		return Decision{
			Timestamp:     now,
			PreviousState: prev,
			State:         StateCooldownLocked,
			Action:        ActionCycleSuppressed,
			Reason:        fmt.Sprintf("Anti-boot-loop cooldown active (%ds remaining); skipping automatic power cycle", rem),
		}
	}

	// 5. Require explicit arming before automatic live cycling.
	if !m.armed && !m.dryRun {
		m.mu.Unlock()
		return Decision{
			Timestamp:     now,
			PreviousState: prev,
			State:         StateSilentFreeze,
			Action:        ActionAlertFreeze,
			Reason:        "Silent freeze confirmed, but auto-cycle relay is DISARMED; manual confirmation required",
		}
	}

	// 6. Execute smart-plug power cycle (driver runs OUTSIDE m.mu!).
	return m.executeCycleUnlocking(ctx, now, prev, "Automatic recovery for confirmed silent bridge-mode freeze", false)
}

// ManualCycle allows an operator to trigger a guarded power cycle from the Apple app or CLI.
// It still enforces confirmation, minimum manual gap, and 24h circuit breaker!
func (m *Machine) ManualCycle(ctx context.Context, confirm bool, reason string) (Decision, error) {
	m.mu.Lock()

	now := m.now()
	m.pruneHistoryLocked(now)
	prev := m.state

	if !confirm {
		m.mu.Unlock()
		return Decision{}, errors.New("manual cycle rejected: confirm=true is required")
	}
	if m.cycleInFlight {
		m.mu.Unlock()
		return Decision{}, errors.New("manual cycle blocked: a smart-plug power cycle is already in progress")
	}
	if m.bootGraceUntil != nil && now.Before(*m.bootGraceUntil) {
		rem := int64(m.bootGraceUntil.Sub(now).Seconds())
		m.mu.Unlock()
		return Decision{}, fmt.Errorf("manual cycle blocked: modem is already rebooting (%ds grace remaining)", rem)
	}
	if m.lastManualCycleAt != nil && now.Sub(*m.lastManualCycleAt) < m.rules.ManualMinGap() {
		rem := int64((m.rules.ManualMinGap() - now.Sub(*m.lastManualCycleAt)).Seconds())
		m.mu.Unlock()
		return Decision{}, fmt.Errorf("manual cycle rate-limited: wait %ds before another manual cycle", rem)
	}
	if len(m.cycleHistory) >= m.rules.MaxCyclesPer24h {
		m.state = StateCircuitOpen
		used := len(m.cycleHistory)
		maxC := m.rules.MaxCyclesPer24h
		m.mu.Unlock()
		return Decision{}, fmt.Errorf("manual cycle blocked: 24h circuit breaker open (%d/%d cycles)", used, maxC)
	}

	if m.activeOutage == nil {
		m.outageSeq++
		m.activeOutage = &OutageEvent{
			ID:                fmt.Sprintf("OUT-%s-%03d", now.Format("20060102-150405"), m.outageSeq),
			StartedAt:         now,
			Kind:              "manual_cycle",
			CarrierMeasured:   m.lastSnapshot.PrimaryCarrierKnown || m.lastSnapshot.PrimaryCarrierUp,
			CarrierStayedUp:   m.lastSnapshot.PrimaryCarrierUp,
			DNSStayedGreen:    m.lastSnapshot.PrimaryDNSOK,
			BackupHeldTraffic: m.lastSnapshot.BackupHealthy,
			BackupLabel:       m.isp.BackupLabel,
		}
	}
	if reason == "" {
		reason = "Guarded manual modem cycle requested by operator"
	}
	dec := m.executeCycleUnlocking(ctx, now, prev, reason, true)
	return dec, nil
}

// executeCycleUnlocking MUST be called with m.mu held and ALWAYS returns with m.mu unlocked.
func (m *Machine) executeCycleUnlocking(ctx context.Context, now time.Time, prev State, reason string, manual bool) Decision {
	// Persist cycle intent BEFORE switching a live relay so crashes cannot bypass cooldown/24h limits.
	if !m.dryRun && m.onStatePersist != nil {
		intent := m.snapshotCycleStateLocked()
		intent.Timestamps = append(intent.Timestamps, now)
		if manual {
			t := now
			intent.LastManualCycleAt = &t
		}
		grace := now.Add(m.rules.PlugOffDuration() + m.rules.ModemBootGrace())
		intent.BootGraceUntil = &grace
		if err := m.onStatePersist(intent); err != nil {
			m.mu.Unlock()
			return Decision{
				Timestamp:     now,
				PreviousState: prev,
				State:         prev,
				Action:        ActionCycleSuppressed,
				Reason:        fmt.Sprintf("Safety block: failed to persist cycle state before relay cut (%v)", err),
			}
		}
	}

	m.cycleInFlight = true
	m.state = StateCyclingPlug
	driver := m.driver
	offDur := m.rules.PlugOffDuration()
	m.mu.Unlock()

	// Execute potentially blocking smart-plug cycle OUTSIDE the FSM lock so /api/v1/status stays responsive.
	res, err := driver.Cycle(ctx, offDur)

	m.mu.Lock()
	defer m.mu.Unlock()
	m.cycleInFlight = false
	doneNow := m.now()

	if err != nil {
		// Pre-send connect failure guard: NEVER burn cooldown or 24h budget if plug was unreachable!
		if plug.IsPreSendUnreachable(err) {
			m.state = StateSilentFreeze
			m.plugUnreachableAlert = true
			m.persistStateBestEffortLocked()
			return Decision{
				Timestamp:     doneNow,
				PreviousState: prev,
				State:         m.state,
				Action:        ActionPlugUnreachable,
				Reason:        fmt.Sprintf("Smart plug unreachable before send (%v); cooldown & 24h retry budget preserved", err),
			}
		}
		// Explicit 4xx rejection (e.g. bad token/404): plug did NOT cut power. Do not claim a cycle!
		if plug.IsRejected(err) {
			m.state = StateSilentFreeze
			m.plugUnreachableAlert = true
			m.persistStateBestEffortLocked()
			return Decision{
				Timestamp:     doneNow,
				PreviousState: prev,
				State:         m.state,
				Action:        ActionPlugRejected,
				Reason:        fmt.Sprintf("Smart plug rejected command (%v); no power cycle occurred", err),
			}
		}
		// Post-send uncertain error: conservatively record cycle so we cannot boot-loop!
		m.recordCycleLocked(doneNow, manual, nil)
		m.state = StateRecovering
		return Decision{
			Timestamp:     doneNow,
			PreviousState: prev,
			State:         m.state,
			Action:        ActionCycleExecuted,
			Reason:        fmt.Sprintf("Post-send plug error (%v); conservatively entered cooldown & boot grace to prevent boot-loop", err),
		}
	}

	m.plugUnreachableAlert = false
	m.recordCycleLocked(doneNow, manual, &res)
	m.state = StateRecovering
	return Decision{
		Timestamp:     doneNow,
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
	// Boot grace starts AFTER the OFF window completes so modem always gets full boot time.
	grace := now.Add(m.rules.ModemBootGrace())
	m.bootGraceUntil = &grace
	m.cycleHistory = append(m.cycleHistory, now)
	m.consecutiveFailures = 0

	if m.activeOutage != nil {
		m.activeOutage.PlugCycled = true
		if res != nil {
			m.activeOutage.PlugDriver = res.Driver
			m.activeOutage.PlugDryRun = res.DryRun
		} else {
			m.activeOutage.PlugDryRun = m.dryRun
		}
	}

	if m.onCycleRecorded != nil {
		snapshot := append([]time.Time(nil), m.cycleHistory...)
		m.onCycleRecorded(snapshot)
	}
	m.persistStateBestEffortLocked()
}

func (m *Machine) snapshotCycleStateLocked() CycleState {
	cs := CycleState{
		Timestamps: append([]time.Time(nil), m.cycleHistory...),
	}
	if m.lastManualCycleAt != nil {
		t := *m.lastManualCycleAt
		cs.LastManualCycleAt = &t
	}
	if m.bootGraceUntil != nil {
		t := *m.bootGraceUntil
		cs.BootGraceUntil = &t
	}
	return cs
}

func (m *Machine) persistStateBestEffortLocked() {
	if m.onStatePersist != nil {
		_ = m.onStatePersist(m.snapshotCycleStateLocked())
	}
}

func (m *Machine) inCooldownLocked(now time.Time) bool {
	if m.lastCycleAt == nil {
		return false
	}
	// Fail closed if system clock rolled backward relative to persisted timestamp.
	if m.lastCycleAt.After(now) {
		return true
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
