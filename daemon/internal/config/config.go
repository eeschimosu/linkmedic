package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"strings"
	"time"
)

// Config defines the complete runtime configuration for linkmedicd.
// Hard safety floors are enforced by Validate() to prevent boot-loops
// and accidental gateway power-offs.
type Config struct {
	SiteName   string          `json:"site_name"`
	ISP        ISPConfig       `json:"isp"`
	Probe      ProbeConfig     `json:"probe"`
	Hysteresis HysteresisRules `json:"hysteresis"`
	UniFi      UniFiConfig     `json:"unifi"`
	Plug       PlugConfig      `json:"plug"`
	LedgerPath string          `json:"ledger_path"`
	ListenAddr string          `json:"listen_addr"`
	DryRun     bool            `json:"dry_run"`
}

type ISPConfig struct {
	Provider      string `json:"provider"`
	ModemModel    string `json:"modem_model"`
	ModemMAC      string `json:"modem_mac"`
	BridgeMode    bool   `json:"bridge_mode"`
	PrimaryIface  string `json:"primary_iface"`
	BackupLabel   string `json:"backup_label"`
	BackupIface   string `json:"backup_iface"`
	AccountRef    string `json:"account_ref"`
	MonthlyFeeEUR float64 `json:"monthly_fee_eur"`
}

type ProbeConfig struct {
	IntervalSeconds int      `json:"interval_seconds"`
	TimeoutSeconds  int      `json:"timeout_seconds"`
	Endpoints       []string `json:"endpoints"`
	DNSTargets      []string `json:"dns_targets"`
	MinSuccesses    int      `json:"min_successes"`
}

type HysteresisRules struct {
	StuckThreshold       int `json:"stuck_threshold"`         // consecutive failed ticks before cycling (>= 2)
	BackupHoldDownMins   int `json:"backup_hold_down_mins"`   // >= 10 mins to never collide with UniFi 600s SLA
	CycleCooldownMins    int `json:"cycle_cooldown_mins"`     // >= 30 mins (default 120 mins)
	MaxCyclesPer24h      int `json:"max_cycles_per_24h"`      // 1..6 (default 4)
	PlugOffSeconds       int `json:"plug_off_seconds"`        // 15..90 s (default 30 s)
	ModemBootGraceSecs   int `json:"modem_boot_grace_secs"`   // 120..600 s (default 240 s)
	ManualMinGapMins     int `json:"manual_min_gap_mins"`     // >= 5 mins between manual cycles
}

type UniFiConfig struct {
	Enabled         bool   `json:"enabled"`
	BaseURL         string `json:"base_url"`
	Site            string `json:"site"`
	APIKeyFile      string `json:"api_key_file"`
	ExpectedWANSLAs string `json:"expected_wan_sla_id"`
}

type PlugConfig struct {
	Driver       string `json:"driver"` // homey, shelly, tplink_matter, mock
	BaseURL      string `json:"base_url"`
	TargetID     string `json:"target_id"`      // Homey flow/device ID or Shelly switch ID ("0")
	HomeyKind    string `json:"homey_kind"`     // "flow" or "device"
	TokenFile    string `json:"token_file"`
	PlugName     string `json:"plug_name"`
	Armed        bool   `json:"armed"`
}

// DefaultConfig returns a safe, production-hardened default configuration
// mirroring the proven Dec 2026 UniFi + Starlink + smart-plug timings.
func DefaultConfig() Config {
	return Config{
		SiteName: "Home Primary",
		ISP: ISPConfig{
			Provider:      "Telenet",
			ModemModel:    "F@ST3896LG-TN",
			ModemMAC:      "00:00:5E:00:53:01",
			BridgeMode:    true,
			PrimaryIface:  "eth3",
			BackupLabel:   "Starlink",
			BackupIface:   "eth4",
			AccountRef:    "CUST-DEMO-001",
			MonthlyFeeEUR: 68.50,
		},
		Probe: ProbeConfig{
			IntervalSeconds: 60,
			TimeoutSeconds:  6,
			Endpoints:       []string{"1.1.1.1:443", "8.8.8.8:443", "9.9.9.9:443"},
			DNSTargets:      []string{"1.1.1.1:53", "8.8.8.8:53"},
			MinSuccesses:    1,
		},
		Hysteresis: HysteresisRules{
			StuckThreshold:     3,
			BackupHoldDownMins: 15,
			CycleCooldownMins:  120,
			MaxCyclesPer24h:    4,
			PlugOffSeconds:     30,
			ModemBootGraceSecs: 240,
			ManualMinGapMins:   5,
		},
		UniFi: UniFiConfig{
			Enabled: false,
			Site:    "default",
		},
		Plug: PlugConfig{
			Driver:    "mock",
			PlugName:  "Modem Smart Plug (Sim)",
			HomeyKind: "flow",
			Armed:     false,
		},
		LedgerPath: "./outages.jsonl",
		ListenAddr: "127.0.0.1:8742",
		DryRun:     true,
	}
}

func LoadFile(path string) (Config, error) {
	cfg := DefaultConfig()
	data, err := os.ReadFile(path)
	if err != nil {
		return cfg, fmt.Errorf("read config %s: %w", path, err)
	}
	if err := json.Unmarshal(data, &cfg); err != nil {
		return cfg, fmt.Errorf("parse config %s: %w", path, err)
	}
	if err := cfg.Validate(); err != nil {
		return cfg, err
	}
	return cfg, nil
}

// Validate enforces all anti-boot-loop and anti-self-sabotage invariants.
func (c Config) Validate() error {
	if len(c.Probe.Endpoints) < 2 {
		return errors.New("probe.endpoints must contain at least 2 independent TCP/TLS targets")
	}
	if c.Probe.IntervalSeconds < 10 {
		return errors.New("probe.interval_seconds must be >= 10")
	}
	if c.Probe.TimeoutSeconds < 2 || c.Probe.TimeoutSeconds >= c.Probe.IntervalSeconds {
		return errors.New("probe.timeout_seconds must be >= 2 and < interval_seconds")
	}
	if c.Probe.MinSuccesses < 1 || c.Probe.MinSuccesses > len(c.Probe.Endpoints) {
		return errors.New("probe.min_successes must be between 1 and len(endpoints)")
	}
	if c.Hysteresis.StuckThreshold < 2 {
		return errors.New("hysteresis.stuck_threshold must be >= 2 to prevent transient false positives")
	}
	if c.Hysteresis.BackupHoldDownMins < 10 {
		return errors.New("hysteresis.backup_hold_down_mins must be >= 10 to avoid colliding with router 600s WAN SLA hold-down")
	}
	if c.Hysteresis.CycleCooldownMins < 30 {
		return errors.New("hysteresis.cycle_cooldown_mins must be >= 30 to prevent modem boot-loops")
	}
	if c.Hysteresis.MaxCyclesPer24h < 1 || c.Hysteresis.MaxCyclesPer24h > 6 {
		return errors.New("hysteresis.max_cycles_per_24h must be between 1 and 6")
	}
	if c.Hysteresis.PlugOffSeconds < 15 || c.Hysteresis.PlugOffSeconds > 120 {
		return errors.New("hysteresis.plug_off_seconds must be between 15 and 120")
	}
	if c.Hysteresis.ModemBootGraceSecs < 120 {
		return errors.New("hysteresis.modem_boot_grace_secs must be >= 120")
	}
	if c.Hysteresis.ManualMinGapMins < 5 {
		return errors.New("hysteresis.manual_min_gap_mins must be >= 5")
	}

	switch c.Plug.Driver {
	case "homey", "shelly", "tplink_matter", "mock":
	default:
		return fmt.Errorf("unsupported plug.driver %q (expected homey, shelly, tplink_matter, or mock)", c.Plug.Driver)
	}

	var gwHost, plugHost string
	if c.UniFi.Enabled {
		gwURL, err := parseStrictHTTPURL("unifi.base_url", c.UniFi.BaseURL)
		if err != nil {
			return err
		}
		gwHost = gwURL.Hostname()
	}
	if c.Plug.Driver != "mock" && c.Plug.BaseURL != "" {
		plugURL, err := parseStrictHTTPURL("plug.base_url", c.Plug.BaseURL)
		if err != nil {
			return err
		}
		plugHost = plugURL.Hostname()
	} else if c.Plug.Driver != "mock" && c.Plug.BaseURL == "" {
		return errors.New("plug.base_url is required for non-mock smart plug drivers")
	}

	// Self-sabotage guard: never allow the smart plug URL host to equal the UniFi gateway host.
	if gwHost != "" && plugHost != "" && strings.EqualFold(gwHost, plugHost) {
		return errors.New("safety guard: plug.base_url host matches unifi.base_url host; never power-cycle the gateway")
	}
	return nil
}

func parseStrictHTTPURL(field, raw string) (*url.URL, error) {
	if strings.TrimSpace(raw) == "" {
		return nil, fmt.Errorf("%s must not be empty", field)
	}
	u, err := url.Parse(raw)
	if err != nil {
		return nil, fmt.Errorf("%s is not a valid URL: %w", field, err)
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return nil, fmt.Errorf("%s must use http or https scheme", field)
	}
	if u.Hostname() == "" {
		return nil, fmt.Errorf("%s must include a valid hostname", field)
	}
	return u, nil
}

func (h HysteresisRules) BackupHoldDown() time.Duration {
	return time.Duration(h.BackupHoldDownMins) * time.Minute
}

func (h HysteresisRules) CycleCooldown() time.Duration {
	return time.Duration(h.CycleCooldownMins) * time.Minute
}

func (h HysteresisRules) PlugOffDuration() time.Duration {
	return time.Duration(h.PlugOffSeconds) * time.Second
}

func (h HysteresisRules) ModemBootGrace() time.Duration {
	return time.Duration(h.ModemBootGraceSecs) * time.Second
}

func (h HysteresisRules) ManualMinGap() time.Duration {
	return time.Duration(h.ManualMinGapMins) * time.Minute
}
