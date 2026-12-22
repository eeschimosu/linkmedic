package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/eeschimosu/linkmedic/daemon/internal/api"
	"github.com/eeschimosu/linkmedic/daemon/internal/config"
	"github.com/eeschimosu/linkmedic/daemon/internal/ledger"
	"github.com/eeschimosu/linkmedic/daemon/internal/plug"
	"github.com/eeschimosu/linkmedic/daemon/internal/probe"
	"github.com/eeschimosu/linkmedic/daemon/internal/sim"
	"github.com/eeschimosu/linkmedic/daemon/internal/statemachine"
	"github.com/eeschimosu/linkmedic/daemon/internal/unifi"
)

const version = "0.2.0"

func main() {
	var (
		configPath = flag.String("config", "", "Path to linkmedic JSON config file")
		listenAddr = flag.String("listen", "", "Override local HTTP API listen address (default 127.0.0.1:8742)")
		simMode    = flag.Bool("sim-mode", false, "Run with offline UniFi + Smart-Plug hardware simulator (zero real plug calls)")
		dryRun     = flag.Bool("dry-run", true, "Log smart-plug cycles without switching any real relay")
		arm        = flag.Bool("arm", false, "Arm automatic smart-plug cycling when silent freeze is confirmed")
		once       = flag.Bool("once", false, "Execute a single probe tick, print JSON decision, and exit")
		showVer    = flag.Bool("version", false, "Print version and exit")
	)
	flag.Parse()

	if *showVer {
		fmt.Printf("linkmedicd %s\n", version)
		return
	}

	explicitFlags := make(map[string]bool)
	flag.Visit(func(f *flag.Flag) {
		explicitFlags[f.Name] = true
	})

	cfg := config.DefaultConfig()
	if *configPath != "" {
		loaded, err := config.LoadFile(*configPath)
		if err != nil {
			log.Fatalf("config error: %v", err)
		}
		cfg = loaded
	}
	if explicitFlags["listen"] && *listenAddr != "" {
		cfg.ListenAddr = *listenAddr
	}
	// Preserve config file dry_run unless --dry-run was explicitly passed on CLI.
	if explicitFlags["dry-run"] {
		cfg.DryRun = *dryRun
	}
	if explicitFlags["arm"] {
		cfg.Plug.Armed = *arm
	}

	if err := cfg.Validate(); err != nil {
		log.Fatalf("invalid config: %v", err)
	}

	apiToken := os.Getenv("LINKMEDIC_API_TOKEN")
	if !isLoopbackListen(cfg.ListenAddr) && apiToken == "" && !(*simMode && cfg.DryRun) {
		log.Fatalf("security guard: binding non-loopback address %q requires LINKMEDIC_API_TOKEN", cfg.ListenAddr)
	}

	ledgerPath := cfg.LedgerPath
	if *simMode {
		ledgerPath = "" // Keep simulation purely in-memory
	}
	store, err := ledger.NewStore(ledgerPath)
	if err != nil {
		log.Fatalf("ledger init error: %v", err)
	}

	var (
		fsm       *statemachine.Machine
		prober    probe.Prober
		simulator *sim.Simulator
	)

	if *simMode {
		simulator = sim.New(cfg, store)
		fsm = simulator.FSM()
		prober = simulator
		log.Printf("linkmedicd %s starting in SAFE OFFLINE SIMULATOR mode (dry_run=%v armed=%v)", version, cfg.DryRun, cfg.Plug.Armed)
	} else {
		driver := buildPlugDriver(cfg)
		fsm = statemachine.New(cfg.Hysteresis, cfg.ISP, driver, cfg.Plug.Armed, cfg.DryRun, nil)
		// Restore durable 24h cycle timestamps so restarts never clear cooldown or circuit breaker!
		fsm.RestoreCycleHistory(store.LoadCycleTimestamps())
		fsm.SetCyclePersistHook(func(ts []time.Time) {
			if err := store.SaveCycleTimestamps(ts); err != nil {
				log.Printf("warning: failed to persist cycle history: %v", err)
			}
		})
		prober = buildLiveProber(cfg)
		log.Printf("linkmedicd %s starting (site=%q driver=%s dry_run=%v armed=%v restored_24h_cycles=%d)", version, cfg.SiteName, cfg.Plug.Driver, cfg.DryRun, cfg.Plug.Armed, fsm.Status().CyclesInLast24h)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if *once {
		dec := api.RunTick(ctx, prober, fsm, store, nil)
		enc := json.NewEncoder(os.Stdout)
		enc.SetIndent("", "  ")
		_ = enc.Encode(dec)
		return
	}

	srv := api.NewServer(cfg, fsm, store, simulator, apiToken, version)

	// Immediate first tick
	dec := api.RunTick(ctx, prober, fsm, store, srv)
	log.Printf("initial tick: state=%s action=%s reason=%s", dec.State, dec.Action, dec.Reason)

	httpServer := &http.Server{
		Addr:              cfg.ListenAddr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
	}

	go func() {
		log.Printf("local telemetry API listening on http://%s (token_auth=%v)", cfg.ListenAddr, apiToken != "")
		if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("http server error: %v", err)
		}
	}()

	interval := time.Duration(cfg.Probe.IntervalSeconds) * time.Second
	if *simMode && interval > 5*time.Second {
		interval = 5 * time.Second
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			log.Println("shutting down linkmedicd cleanly...")
			shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			_ = httpServer.Shutdown(shutdownCtx)
			cancel()
			return
		case <-ticker.C:
			dec := api.RunTick(ctx, prober, fsm, store, srv)
			if dec.Action != statemachine.ActionNone {
				log.Printf("watchdog event: %s -> %s (%s): %s", dec.PreviousState, dec.State, dec.Action, dec.Reason)
			}
		}
	}
}

func isLoopbackListen(addr string) bool {
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		return false
	}
	if host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

func buildPlugDriver(cfg config.Config) plug.Driver {
	var raw plug.Driver
	switch cfg.Plug.Driver {
	case "homey":
		raw = &plug.HomeyDriver{
			BaseURL:   cfg.Plug.BaseURL,
			TargetID:  cfg.Plug.TargetID,
			Kind:      cfg.Plug.HomeyKind,
			TokenFile: cfg.Plug.TokenFile,
			PlugName:  cfg.Plug.PlugName,
		}
	case "shelly":
		swID, _ := strconv.Atoi(cfg.Plug.TargetID)
		raw = &plug.ShellyDriver{
			BaseURL:  cfg.Plug.BaseURL,
			SwitchID: swID,
			PlugName: cfg.Plug.PlugName,
		}
	case "tplink_matter":
		raw = &plug.TPLinkMatterDriver{
			BaseURL:   cfg.Plug.BaseURL,
			TargetID:  cfg.Plug.TargetID,
			TokenFile: cfg.Plug.TokenFile,
			PlugName:  cfg.Plug.PlugName,
		}
	default:
		raw = plug.NewMockDriver(cfg.Plug.PlugName)
	}
	return &plug.DryRunWrapper{Inner: raw, DryRun: cfg.DryRun, Plug: cfg.Plug.PlugName}
}

type enrichedProber struct {
	live  *probe.LiveProber
	unifi unifi.Reader
}

func (e *enrichedProber) Probe(ctx context.Context) probe.Snapshot {
	snap := e.live.Probe(ctx)
	if e.unifi != nil {
		if wan, err := e.unifi.ReadWANStatus(ctx); err == nil {
			snap.PrimaryCarrierUp = wan.PrimaryCarrierUp
			snap.ActiveWAN = wan.ActiveWAN
			snap.BackupHealthy = wan.BackupHealthy
			snap.BackupLatencyMS = wan.BackupLatencyMS
			snap.WANSLADrifted = wan.WANSLADrifted
		}
	}
	return snap
}

func buildLiveProber(cfg config.Config) probe.Prober {
	lp := probe.NewLiveProber(
		cfg.Probe.Endpoints,
		cfg.Probe.DNSTargets,
		time.Duration(cfg.Probe.TimeoutSeconds)*time.Second,
		cfg.Probe.MinSuccesses,
	)
	var u unifi.Reader
	if cfg.UniFi.Enabled {
		u = &unifi.HTTPReader{
			BaseURL:        cfg.UniFi.BaseURL,
			Site:           cfg.UniFi.Site,
			APIKeyFile:     cfg.UniFi.APIKeyFile,
			PrimaryIface:   cfg.ISP.PrimaryIface,
			BackupIface:    cfg.ISP.BackupIface,
			BackupLabel:    cfg.ISP.BackupLabel,
			ExpectedWANSLA: cfg.UniFi.ExpectedWANSLAs,
		}
	}
	return &enrichedProber{live: lp, unifi: u}
}
