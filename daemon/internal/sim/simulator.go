package sim

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/eeschimosu/linkmedic/daemon/internal/config"
	"github.com/eeschimosu/linkmedic/daemon/internal/ledger"
	"github.com/eeschimosu/linkmedic/daemon/internal/plug"
	"github.com/eeschimosu/linkmedic/daemon/internal/probe"
	"github.com/eeschimosu/linkmedic/daemon/internal/statemachine"
	"github.com/eeschimosu/linkmedic/daemon/internal/unifi"
)

// Scenario names supported by the offline hardware simulator.
const (
	ScenarioHealthy        = "healthy"
	ScenarioSilentFreeze   = "silent_freeze"
	ScenarioUpstreamOutage = "upstream_outage"
	ScenarioPlugUnreachable = "plug_unreachable"
	ScenarioWANSLADrift    = "wan_sla_drift"
)

// Simulator wires MockProber + MockUniFi + MockPlug + FSM + Ledger so every
// failure mode can be tested end-to-end with zero real hardware calls.
type Simulator struct {
	mu       sync.Mutex
	scenario string
	unifi    *unifi.MockReader
	plug     *plug.MockDriver
	fsm      *statemachine.Machine
	store    *ledger.Store
	cfg      config.Config
}

func New(cfg config.Config, store *ledger.Store) *Simulator {
	u := unifi.NewMockReader(cfg.ISP.PrimaryIface, cfg.ISP.BackupIface, cfg.ISP.BackupLabel)
	p := plug.NewMockDriver(cfg.Plug.PlugName)
	s := &Simulator{
		scenario: ScenarioHealthy,
		unifi:    u,
		plug:     p,
		store:    store,
		cfg:      cfg,
	}

	// When the simulated smart plug cycles, drop eth3 carrier immediately -> UniFi fails over to Starlink!
	p.OnCycle = func(_ time.Duration) {
		u.SetStatus(func(st *unifi.WANStatus) {
			st.PrimaryCarrierUp = false
			st.ActiveWAN = "backup"
		})
	}

	var driver plug.Driver = p
	if cfg.DryRun {
		driver = &plug.DryRunWrapper{Inner: p, DryRun: true, Plug: cfg.Plug.PlugName}
	}
	s.fsm = statemachine.New(cfg.Hysteresis, cfg.ISP, driver, cfg.Plug.Armed, cfg.DryRun, nil)

	// Seed realistic historical outages inspired by the verified Dec 2026 Telenet bridge freezes
	if len(store.List()) == 0 {
		t1 := time.Date(2026, 12, 9, 17, 29, 0, 0, time.UTC)
		r1 := t1.Add(18 * time.Minute)
		t2 := time.Date(2026, 12, 14, 18, 9, 0, 0, time.UTC)
		r2 := t2.Add(23 * time.Minute)
		t3 := time.Date(2026, 12, 19, 3, 34, 0, 0, time.UTC)
		r3 := t3.Add(43 * time.Minute)
		t4 := time.Date(2026, 12, 20, 11, 14, 0, 0, time.UTC)
		r4 := t4.Add(3*time.Minute + 32*time.Second)

		store.Seed([]statemachine.OutageEvent{
			{
				ID: "OUT-20261209-001", StartedAt: t1, RecoveredAt: &r1, DurationSeconds: 1080,
				Kind: "silent_bridge_freeze", CarrierStayedUp: true, DNSStayedGreen: true,
				BackupHeldTraffic: true, BackupLabel: "Starlink", PlugCycled: false,
				RecoveryNote: "Modem froze post-bridge; self-recovered after 18m (pre-auto-cycle)",
			},
			{
				ID: "OUT-20261214-002", StartedAt: t2, RecoveredAt: &r2, DurationSeconds: 1380,
				Kind: "silent_bridge_freeze", CarrierStayedUp: true, DNSStayedGreen: true,
				BackupHeldTraffic: true, BackupLabel: "Starlink", PlugCycled: false,
				RecoveryNote: "Identical bridge TCP black-hole while DNS answered in 14ms",
			},
			{
				ID: "OUT-20261219-003", StartedAt: t3, RecoveredAt: &r3, DurationSeconds: 2580,
				Kind: "silent_bridge_freeze", CarrierStayedUp: true, DNSStayedGreen: true,
				BackupHeldTraffic: true, BackupLabel: "Starlink", PlugCycled: true, PlugDriver: "homey",
				RecoveryNote: "Power-cycle restored TCP; UniFi eth3 stayed green entire 43m window",
			},
			{
				ID: "OUT-20261220-004", StartedAt: t4, RecoveredAt: &r4, DurationSeconds: 212,
				Kind: "silent_bridge_freeze", CarrierStayedUp: true, DNSStayedGreen: true,
				BackupHeldTraffic: true, BackupLabel: "Starlink", PlugCycled: true, PlugDriver: "homey",
				RecoveryNote: "LinkMedic auto-cycled smart plug at 3m; Starlink held traffic in 2s; primary restored cleanly",
			},
		})
	}
	return s
}

func (s *Simulator) FSM() *statemachine.Machine { return s.fsm }
func (s *Simulator) UniFi() *unifi.MockReader   { return s.unifi }
func (s *Simulator) Plug() *plug.MockDriver     { return s.plug }

func (s *Simulator) SetScenario(name string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	switch name {
	case ScenarioHealthy:
		s.scenario = name
		s.unifi.SetStatus(func(st *unifi.WANStatus) {
			st.PrimaryCarrierUp = true
			st.ActiveWAN = "primary"
			st.WANSLADrifted = false
		})
	case ScenarioSilentFreeze:
		s.scenario = name
		s.unifi.SetStatus(func(st *unifi.WANStatus) {
			st.PrimaryCarrierUp = true
			st.ActiveWAN = "primary"
		})
	case ScenarioUpstreamOutage:
		s.scenario = name
		s.unifi.SetStatus(func(st *unifi.WANStatus) {
			st.PrimaryCarrierUp = false
			st.ActiveWAN = "backup"
		})
	case ScenarioPlugUnreachable:
		s.scenario = ScenarioSilentFreeze
		s.plug.SetNextError(&plug.CycleError{
			Class: plug.ErrClassPreSendUnreachable,
			Err:   errors.New("dial tcp 192.0.2.50:80: connect: no route to host"),
		})
	case ScenarioWANSLADrift:
		s.scenario = ScenarioHealthy
		s.unifi.SetStatus(func(st *unifi.WANStatus) {
			st.WANSLADrifted = true
		})
	default:
		return fmt.Errorf("unknown scenario %q", name)
	}
	return nil
}

func (s *Simulator) CurrentScenario() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.scenario
}

// Probe implements probe.Prober deterministically from the active scenario.
func (s *Simulator) Probe(ctx context.Context) probe.Snapshot {
	s.mu.Lock()
	sc := s.scenario
	s.mu.Unlock()

	wan, _ := s.unifi.ReadWANStatus(ctx)
	now := time.Now().UTC()

	switch sc {
	case ScenarioSilentFreeze:
		return probe.Snapshot{
			Timestamp:        now,
			PrimaryCarrierUp: wan.PrimaryCarrierUp,
			PrimaryDNSOK:     true,
			PrimaryDNSMS:     14,
			TCPPassed:        0,
			TCPTotal:         3,
			TCPHealthy:       false,
			AvgLatencyMS:     0,
			ActiveWAN:        wan.ActiveWAN,
			BackupHealthy:    wan.BackupHealthy,
			BackupLatencyMS:  wan.BackupLatencyMS,
			WANSLADrifted:    wan.WANSLADrifted,
			Endpoints: []probe.EndpointResult{
				{Endpoint: "1.1.1.1:443", OK: false, LatencyMS: 6000, Error: "i/o timeout (silent bridge freeze)"},
				{Endpoint: "8.8.8.8:443", OK: false, LatencyMS: 6000, Error: "i/o timeout (silent bridge freeze)"},
				{Endpoint: "9.9.9.9:443", OK: false, LatencyMS: 6000, Error: "i/o timeout (silent bridge freeze)"},
			},
		}
	case ScenarioUpstreamOutage:
		return probe.Snapshot{
			Timestamp:        now,
			PrimaryCarrierUp: false,
			PrimaryDNSOK:     false,
			PrimaryDNSMS:     0,
			TCPPassed:        0,
			TCPTotal:         3,
			TCPHealthy:       false,
			ActiveWAN:        "backup",
			BackupHealthy:    true,
			BackupLatencyMS:  29,
			WANSLADrifted:    wan.WANSLADrifted,
			Endpoints: []probe.EndpointResult{
				{Endpoint: "1.1.1.1:443", OK: false, LatencyMS: 6000, Error: "no route to host"},
				{Endpoint: "8.8.8.8:443", OK: false, LatencyMS: 6000, Error: "no route to host"},
				{Endpoint: "9.9.9.9:443", OK: false, LatencyMS: 6000, Error: "no route to host"},
			},
		}
	default:
		return probe.Snapshot{
			Timestamp:        now,
			PrimaryCarrierUp: wan.PrimaryCarrierUp,
			PrimaryDNSOK:     true,
			PrimaryDNSMS:     13,
			TCPPassed:        3,
			TCPTotal:         3,
			TCPHealthy:       true,
			AvgLatencyMS:     15,
			ActiveWAN:        "primary",
			BackupHealthy:    wan.BackupHealthy,
			BackupLatencyMS:  wan.BackupLatencyMS,
			WANSLADrifted:    wan.WANSLADrifted,
			Endpoints: []probe.EndpointResult{
				{Endpoint: "1.1.1.1:443", OK: true, LatencyMS: 14},
				{Endpoint: "8.8.8.8:443", OK: true, LatencyMS: 16},
				{Endpoint: "9.9.9.9:443", OK: true, LatencyMS: 15},
			},
		}
	}
}
