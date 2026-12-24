package statemachine_test

import (
	"context"
	"errors"
	"math/rand"
	"testing"
	"time"

	"github.com/eeschimosu/linkmedic/daemon/internal/config"
	"github.com/eeschimosu/linkmedic/daemon/internal/plug"
	"github.com/eeschimosu/linkmedic/daemon/internal/probe"
	"github.com/eeschimosu/linkmedic/daemon/internal/statemachine"
)

type fakeClock struct {
	t time.Time
}

func newFakeClock() *fakeClock {
	return &fakeClock{t: time.Date(2026, 12, 20, 4, 30, 0, 0, time.UTC)}
}

func (c *fakeClock) Now() time.Time        { return c.t }
func (c *fakeClock) Advance(d time.Duration) { c.t = c.t.Add(d) }

func healthySnap(ts time.Time) probe.Snapshot {
	return probe.Snapshot{
		Timestamp:        ts,
		PrimaryCarrierUp: true,
		PrimaryDNSOK:     true,
		PrimaryDNSMS:     14,
		TCPPassed:        3,
		TCPTotal:         3,
		TCPHealthy:       true,
		AvgLatencyMS:     16,
		ActiveWAN:        "primary",
		BackupHealthy:    true,
		BackupLatencyMS:  28,
	}
}

func silentFreezeSnap(ts time.Time) probe.Snapshot {
	return probe.Snapshot{
		Timestamp:        ts,
		PrimaryCarrierUp: true,  // Ethernet link stays UP!
		PrimaryDNSOK:     true,  // DNS probes stay green at 15ms (fools UniFi WAN SLA)!
		PrimaryDNSMS:     15,
		TCPPassed:        0,
		TCPTotal:         3,
		TCPHealthy:       false, // Every new TCP/TLS flow silently black-holes!
		ActiveWAN:        "primary",
		BackupHealthy:    true,
		BackupLatencyMS:  27,
	}
}

func TestSilentBridgeFreezeDetectionAndCleanRecovery(t *testing.T) {
	clk := newFakeClock()
	cfg := config.DefaultConfig()
	mockPlug := plug.NewMockDriver("Fibaro Telenet Modem")
	fsm := statemachine.New(cfg.Hysteresis, cfg.ISP, mockPlug, true, false, clk.Now)
	ctx := context.Background()

	// 1. Baseline healthy
	dec := fsm.Evaluate(ctx, healthySnap(clk.Now()))
	if dec.State != statemachine.StateHealthy || mockPlug.Cycles() != 0 {
		t.Fatalf("expected HEALTHY with 0 cycles, got %s (%d cycles)", dec.State, mockPlug.Cycles())
	}

	// 2. Two consecutive silent freeze ticks -> DEGRADED, still 0 cycles (no false trigger)
	for i := 1; i <= 2; i++ {
		clk.Advance(time.Minute)
		dec = fsm.Evaluate(ctx, silentFreezeSnap(clk.Now()))
		if dec.State != statemachine.StateDegraded || mockPlug.Cycles() != 0 {
			t.Fatalf("tick %d: expected DEGRADED with 0 cycles, got %s (%d cycles)", i, dec.State, mockPlug.Cycles())
		}
	}

	// 3. Third consecutive silent freeze tick -> triggers guarded smart-plug cycle!
	clk.Advance(time.Minute)
	dec = fsm.Evaluate(ctx, silentFreezeSnap(clk.Now()))
	if dec.Action != statemachine.ActionCycleExecuted || dec.State != statemachine.StateRecovering || mockPlug.Cycles() != 1 {
		t.Fatalf("tick 3: expected CYCLE_EXECUTED -> RECOVERING (1 cycle), got action=%s state=%s cycles=%d", dec.Action, dec.State, mockPlug.Cycles())
	}

	// 4. During 240s modem boot grace window, further failures do NOT trigger another cycle
	for i := 0; i < 3; i++ {
		clk.Advance(time.Minute)
		dec = fsm.Evaluate(ctx, silentFreezeSnap(clk.Now()))
		if dec.State != statemachine.StateRecovering || mockPlug.Cycles() != 1 {
			t.Fatalf("during boot grace: expected RECOVERING with 1 cycle, got %s (%d)", dec.State, mockPlug.Cycles())
		}
	}

	// 5. Modem finishes rebooting -> TCP/TLS passes -> Outage closes with full forensic proof!
	clk.Advance(time.Minute)
	dec = fsm.Evaluate(ctx, healthySnap(clk.Now()))
	if dec.Action != statemachine.ActionRecovered || dec.ClosedOutage == nil {
		t.Fatalf("expected RECOVERED with closed outage, got action=%s closed=%v", dec.Action, dec.ClosedOutage)
	}
	if !dec.ClosedOutage.CarrierStayedUp || !dec.ClosedOutage.DNSStayedGreen || !dec.ClosedOutage.PlugCycled {
		t.Fatalf("expected forensic proof flags set on closed outage: %+v", dec.ClosedOutage)
	}
	if dec.State != statemachine.StateCooldownLocked {
		t.Fatalf("expected COOLDOWN_LOCKED after recent recovery, got %s", dec.State)
	}
}

func TestZeroBootLoopDuringPermanentISPOutage(t *testing.T) {
	clk := newFakeClock()
	cfg := config.DefaultConfig() // 120m cooldown, max 4 cycles per 24h
	mockPlug := plug.NewMockDriver("Shelly Plug S")
	fsm := statemachine.New(cfg.Hysteresis, cfg.ISP, mockPlug, true, false, clk.Now)
	ctx := context.Background()

	// Simulate a brutal 24-hour permanent ISP outage ticking every 1 minute (1,440 ticks!)
	var cycleTimes []time.Time
	for tick := 0; tick < 24*60; tick++ {
		dec := fsm.Evaluate(ctx, silentFreezeSnap(clk.Now()))
		if dec.Action == statemachine.ActionCycleExecuted {
			cycleTimes = append(cycleTimes, clk.Now())
		}
		clk.Advance(time.Minute)
	}

	// Must NEVER exceed MaxCyclesPer24h (4)
	if len(cycleTimes) != cfg.Hysteresis.MaxCyclesPer24h {
		t.Fatalf("expected exactly %d cycles in 24h permanent outage, got %d", cfg.Hysteresis.MaxCyclesPer24h, len(cycleTimes))
	}
	// Must NEVER violate CycleCooldown (120m) between any two consecutive cycles
	for i := 1; i < len(cycleTimes); i++ {
		gap := cycleTimes[i].Sub(cycleTimes[i-1])
		if gap < cfg.Hysteresis.CycleCooldown() {
			t.Fatalf("BOOT-LOOP VIOLATION: gap between cycle %d and %d was %s (< %s)", i-1, i, gap, cfg.Hysteresis.CycleCooldown())
		}
	}
	if fsm.Status().State != statemachine.StateCircuitOpen {
		t.Fatalf("expected CIRCUIT_OPEN after 24h cap reached, got %s", fsm.Status().State)
	}
}

func TestPreSendUnreachableDoesNotBurnCooldownOrBudget(t *testing.T) {
	clk := newFakeClock()
	cfg := config.DefaultConfig()
	mockPlug := plug.NewMockDriver("Homey Flow")
	fsm := statemachine.New(cfg.Hysteresis, cfg.ISP, mockPlug, true, false, clk.Now)
	ctx := context.Background()

	// Inject pre-send TCP dial failure (e.g. Tailscale tunnel temporarily unreachable)
	mockPlug.SetNextError(&plug.CycleError{
		Class: plug.ErrClassPreSendUnreachable,
		Err:   errors.New("dial tcp 192.0.2.50:80: connect: no route to host"),
	})

	for i := 0; i < 3; i++ {
		clk.Advance(time.Minute)
		dec := fsm.Evaluate(ctx, silentFreezeSnap(clk.Now()))
		if i == 2 && dec.Action != statemachine.ActionPlugUnreachable {
			t.Fatalf("expected PLUG_UNREACHABLE_RETRY_PRESERVED, got %s", dec.Action)
		}
	}

	st := fsm.Status()
	if st.CyclesInLast24h != 0 || st.CooldownRemainingS != 0 {
		t.Fatalf("pre-send failure MUST NOT burn budget or cooldown: cycles=%d cooldown=%ds", st.CyclesInLast24h, st.CooldownRemainingS)
	}

	// Next minute, Homey becomes reachable -> cycle executes immediately without waiting 2 hours!
	clk.Advance(time.Minute)
	dec := fsm.Evaluate(ctx, silentFreezeSnap(clk.Now()))
	if dec.Action != statemachine.ActionCycleExecuted || mockPlug.Cycles() != 1 {
		t.Fatalf("expected immediate recovery cycle once plug became reachable, got %s (cycles=%d)", dec.Action, mockPlug.Cycles())
	}
}

func TestBackupHoldDownPreventsUniFiSLACollision(t *testing.T) {
	clk := newFakeClock()
	cfg := config.DefaultConfig() // BackupHoldDown = 15m
	mockPlug := plug.NewMockDriver("Fibaro Modem")
	fsm := statemachine.New(cfg.Hysteresis, cfg.ISP, mockPlug, true, false, clk.Now)
	ctx := context.Background()

	backupSnap := func(ts time.Time) probe.Snapshot {
		s := silentFreezeSnap(ts)
		s.ActiveWAN = "backup" // UniFi already failed over to Starlink
		return s
	}

	// For the first 14 minutes on Starlink backup, FSM MUST suppress cycling
	for m := 0; m < 15; m++ {
		dec := fsm.Evaluate(ctx, backupSnap(clk.Now()))
		if mockPlug.Cycles() != 0 {
			t.Fatalf("minute %d: cycled during backup hold-down! decision=%+v", m, dec)
		}
		clk.Advance(time.Minute)
	}

	// After 15 min hold-down + StuckThreshold ticks, now it may cycle
	for m := 0; m < cfg.Hysteresis.StuckThreshold; m++ {
		fsm.Evaluate(ctx, backupSnap(clk.Now()))
		clk.Advance(time.Minute)
	}
	if mockPlug.Cycles() != 1 {
		t.Fatalf("expected 1 cycle after backup hold-down expired, got %d", mockPlug.Cycles())
	}
}

func TestRandomizedPropertyZeroBootLoopsAcross10000Ticks(t *testing.T) {
	rng := rand.New(rand.NewSource(20261220))
	clk := newFakeClock()
	cfg := config.DefaultConfig()
	mockPlug := plug.NewMockDriver("Chaos Plug")
	fsm := statemachine.New(cfg.Hysteresis, cfg.ISP, mockPlug, true, false, clk.Now)
	ctx := context.Background()

	var allCycles []time.Time
	for i := 0; i < 10000; i++ {
		var snap probe.Snapshot
		r := rng.Intn(100)
		switch {
		case r < 40:
			snap = healthySnap(clk.Now())
		case r < 80:
			snap = silentFreezeSnap(clk.Now())
		default:
			snap = silentFreezeSnap(clk.Now())
			snap.ActiveWAN = "backup"
		}
		// Randomly inject pre-send and post-send errors
		if rng.Intn(20) == 0 {
			mockPlug.SetNextError(&plug.CycleError{Class: plug.ErrClassPreSendUnreachable, Err: errors.New("dial timeout")})
		} else if rng.Intn(30) == 0 {
			mockPlug.SetNextError(&plug.CycleError{Class: plug.ErrClassPostSendUncertain, Err: errors.New("read EOF")})
		}

		dec := fsm.Evaluate(ctx, snap)
		if dec.Action == statemachine.ActionCycleExecuted {
			now := clk.Now()
			// Invariant A: No two automatic cycles ever closer than CycleCooldown
			if len(allCycles) > 0 {
				if gap := now.Sub(allCycles[len(allCycles)-1]); gap < cfg.Hysteresis.CycleCooldown() {
					t.Fatalf("PROPERTY VIOLATION at tick %d: cooldown gap %s < %s", i, gap, cfg.Hysteresis.CycleCooldown())
				}
			}
			allCycles = append(allCycles, now)
			// Invariant B: Sliding 24h window never exceeds MaxCyclesPer24h
			in24h := 0
			for _, ct := range allCycles {
				if now.Sub(ct) < 24*time.Hour {
					in24h++
				}
			}
			if in24h > cfg.Hysteresis.MaxCyclesPer24h {
				t.Fatalf("PROPERTY VIOLATION at tick %d: %d cycles in 24h > max %d", i, in24h, cfg.Hysteresis.MaxCyclesPer24h)
			}
		}
		clk.Advance(time.Minute)
	}
}

func TestConfigSafetyFloorsRejectDangerousSettings(t *testing.T) {
	cases := []struct {
		name   string
		mutate func(*config.Config)
	}{
		{"cooldown too low", func(c *config.Config) { c.Hysteresis.CycleCooldownMins = 5 }},
		{"stuck threshold 1", func(c *config.Config) { c.Hysteresis.StuckThreshold = 1 }},
		{"backup hold-down too short", func(c *config.Config) { c.Hysteresis.BackupHoldDownMins = 3 }},
		{"24h cycles too high", func(c *config.Config) { c.Hysteresis.MaxCyclesPer24h = 20 }},
		{"single probe endpoint", func(c *config.Config) { c.Probe.Endpoints = []string{"1.1.1.1:443"} }},
		{"gateway self-sabotage", func(c *config.Config) {
			c.UniFi.Enabled = true
			c.UniFi.BaseURL = "https://192.0.2.1"
			c.Plug.Driver = "shelly"
			c.Plug.BaseURL = "http://192.0.2.1"
		}},
		{"gateway self-sabotage case-insensitive", func(c *config.Config) {
			c.UniFi.Enabled = true
			c.UniFi.BaseURL = "https://UNIFI.LAN"
			c.Plug.Driver = "shelly"
			c.Plug.BaseURL = "http://unifi.lan"
		}},
		{"malformed plug url", func(c *config.Config) {
			c.Plug.Driver = "shelly"
			c.Plug.BaseURL = "://bad-url"
		}},
		{"malformed unifi url", func(c *config.Config) {
			c.UniFi.Enabled = true
			c.UniFi.BaseURL = "ftp://192.0.2.1"
		}},
		{"non-mock missing plug url", func(c *config.Config) {
			c.Plug.Driver = "shelly"
			c.Plug.BaseURL = ""
		}},
		{"shelly non-integer target_id", func(c *config.Config) {
			c.Plug.Driver = "shelly"
			c.Plug.BaseURL = "http://192.0.2.74"
			c.Plug.TargetID = "abc"
		}},
		{"homey empty target_id", func(c *config.Config) {
			c.Plug.Driver = "homey"
			c.Plug.BaseURL = "http://192.0.2.50"
			c.Plug.TargetID = ""
		}},
		{"duplicate probe endpoints", func(c *config.Config) {
			c.Probe.Endpoints = []string{"1.1.1.1:443", "1.1.1.1:443"}
		}},
		{"endpoint missing port", func(c *config.Config) {
			c.Probe.Endpoints = []string{"1.1.1.1", "8.8.8.8:443"}
		}},
		{"gateway_host self-sabotage with trailing dot", func(c *config.Config) {
			c.GatewayHost = "router.lan."
			c.Plug.Driver = "shelly"
			c.Plug.BaseURL = "http://ROUTER.LAN"
			c.Plug.TargetID = "0"
		}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			c := config.DefaultConfig()
			tc.mutate(&c)
			if err := c.Validate(); err == nil {
				t.Fatalf("expected validation error for %s, got nil", tc.name)
			}
		})
	}
}

func TestRestartRestoresCooldownAnd24hCircuitBreaker(t *testing.T) {
	clk := newFakeClock()
	cfg := config.DefaultConfig() // 120m cooldown, max 4 cycles per 24h
	ctx := context.Background()

	// Process instance #1 cycles once and persists timestamps via hook
	var persisted []time.Time
	mock1 := plug.NewMockDriver("Shelly Modem")
	fsm1 := statemachine.New(cfg.Hysteresis, cfg.ISP, mock1, true, false, clk.Now)
	fsm1.SetCyclePersistHook(func(ts []time.Time) {
		persisted = append([]time.Time(nil), ts...)
	})
	for i := 0; i < 3; i++ {
		clk.Advance(time.Minute)
		fsm1.Evaluate(ctx, silentFreezeSnap(clk.Now()))
	}
	if mock1.Cycles() != 1 || len(persisted) != 1 {
		t.Fatalf("expected 1 committed & persisted cycle, got cycles=%d persisted=%d", mock1.Cycles(), len(persisted))
	}

	// Simulate daemon restart 10 minutes later while modem is STILL frozen!
	clk.Advance(10 * time.Minute)
	mock2 := plug.NewMockDriver("Shelly Modem")
	fsm2 := statemachine.New(cfg.Hysteresis, cfg.ISP, mock2, true, false, clk.Now)
	fsm2.RestoreCycleHistory(persisted)

	if fsm2.Status().State != statemachine.StateCooldownLocked {
		t.Fatalf("expected restored state COOLDOWN_LOCKED, got %s", fsm2.Status().State)
	}
	for i := 0; i < 5; i++ {
		clk.Advance(time.Minute)
		dec := fsm2.Evaluate(ctx, silentFreezeSnap(clk.Now()))
		if mock2.Cycles() != 0 {
			t.Fatalf("RESTART BOOT-LOOP: cycled during restored cooldown! dec=%+v", dec)
		}
	}

	// Simulate restart with 4 cycles already in last 24h -> must open circuit breaker immediately!
	now := clk.Now()
	fourCycles := []time.Time{
		now.Add(-12 * time.Hour),
		now.Add(-9 * time.Hour),
		now.Add(-6 * time.Hour),
		now.Add(-3 * time.Hour),
	}
	mock3 := plug.NewMockDriver("Shelly Modem")
	fsm3 := statemachine.New(cfg.Hysteresis, cfg.ISP, mock3, true, false, clk.Now)
	fsm3.RestoreCycleHistory(fourCycles)
	if fsm3.Status().State != statemachine.StateCircuitOpen {
		t.Fatalf("expected CIRCUIT_OPEN when 4/4 cycles restored, got %s", fsm3.Status().State)
	}
	for i := 0; i < 4; i++ {
		clk.Advance(time.Minute)
		fsm3.Evaluate(ctx, silentFreezeSnap(clk.Now()))
	}
	if mock3.Cycles() != 0 {
		t.Fatalf("RESTART CIRCUIT-BREAKER VIOLATION: cycled with 4/4 restored cycles")
	}
}

func TestPlugRejectedDoesNotBurnBudgetOrClaimCycle(t *testing.T) {
	clk := newFakeClock()
	cfg := config.DefaultConfig()
	mockPlug := plug.NewMockDriver("Shelly Auth")
	fsm := statemachine.New(cfg.Hysteresis, cfg.ISP, mockPlug, true, false, clk.Now)
	ctx := context.Background()

	mockPlug.SetNextError(&plug.CycleError{Class: plug.ErrClassRejected, Err: errors.New("HTTP 401")})
	var dec statemachine.Decision
	for i := 0; i < 3; i++ {
		clk.Advance(time.Minute)
		dec = fsm.Evaluate(ctx, silentFreezeSnap(clk.Now()))
	}
	if dec.Action != statemachine.ActionPlugRejected {
		t.Fatalf("expected PLUG_REJECTED, got %s", dec.Action)
	}
	st := fsm.Status()
	if st.CyclesInLast24h != 0 || st.CooldownRemainingS != 0 {
		t.Fatalf("4xx plug rejection must not burn cycle budget or cooldown: %+v", st)
	}
}

func TestUnknownActiveWANSuppressesAutoCycle(t *testing.T) {
	clk := newFakeClock()
	cfg := config.DefaultConfig()
	mockPlug := plug.NewMockDriver("Shelly Modem")
	fsm := statemachine.New(cfg.Hysteresis, cfg.ISP, mockPlug, true, false, clk.Now)
	ctx := context.Background()

	for i := 0; i < 5; i++ {
		clk.Advance(time.Minute)
		snap := silentFreezeSnap(clk.Now())
		snap.ActiveWAN = "unknown"
		dec := fsm.Evaluate(ctx, snap)
		if dec.Action != statemachine.ActionCycleSuppressed {
			t.Fatalf("expected CYCLE_SUPPRESSED on active_wan=unknown, got %s", dec.Action)
		}
	}
	if mockPlug.Cycles() != 0 {
		t.Fatalf("must never auto-cycle when gateway state is unknown, got %d cycles", mockPlug.Cycles())
	}
}

func TestFuturePersistedTimestampFailsClosedIntoCooldown(t *testing.T) {
	clk := newFakeClock()
	cfg := config.DefaultConfig()
	mockPlug := plug.NewMockDriver("Shelly Modem")
	fsm := statemachine.New(cfg.Hysteresis, cfg.ISP, mockPlug, true, false, clk.Now)
	ctx := context.Background()

	// Simulates a device rebooting with an unsynced clock behind persisted cycle timestamps.
	futureCycle := clk.Now().Add(4 * time.Hour)
	fsm.RestoreCycleHistory([]time.Time{futureCycle})
	if fsm.Status().State != statemachine.StateCooldownLocked || fsm.Status().CooldownRemainingS == 0 {
		t.Fatalf("future timestamp must fail CLOSED into COOLDOWN_LOCKED, got %+v", fsm.Status())
	}
	for i := 0; i < 4; i++ {
		clk.Advance(time.Minute)
		fsm.Evaluate(ctx, silentFreezeSnap(clk.Now()))
	}
	if mockPlug.Cycles() != 0 {
		t.Fatalf("clock rollback bypassed cooldown: got %d cycles", mockPlug.Cycles())
	}
}
