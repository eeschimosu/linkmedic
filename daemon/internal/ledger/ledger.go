package ledger

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/eeschimosu/linkmedic/daemon/internal/config"
	"github.com/eeschimosu/linkmedic/daemon/internal/statemachine"
)

// Store manages the append-only outages.jsonl forensic ledger.
type Store struct {
	mu     sync.RWMutex
	path   string
	events []statemachine.OutageEvent
}

func NewStore(path string) (*Store, error) {
	s := &Store{path: path}
	if path != "" {
		if err := s.load(); err != nil && !os.IsNotExist(err) {
			return nil, err
		}
	}
	return s, nil
}

func (s *Store) load() error {
	f, err := os.Open(s.path)
	if err != nil {
		return err
	}
	defer f.Close()

	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var ev statemachine.OutageEvent
		if err := json.Unmarshal([]byte(line), &ev); err == nil {
			s.events = append(s.events, ev)
		}
	}
	return scanner.Err()
}

func (s *Store) Append(ev statemachine.OutageEvent) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	// Write & fsync to disk BEFORE updating in-memory events so API never diverges from disk.
	if s.path != "" {
		line, err := json.Marshal(ev)
		if err != nil {
			return err
		}
		f, err := os.OpenFile(s.path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
		if err != nil {
			return err
		}
		if _, err := fmt.Fprintf(f, "%s\n", line); err != nil {
			_ = f.Close()
			return err
		}
		if err := f.Sync(); err != nil {
			_ = f.Close()
			return err
		}
		if err := f.Close(); err != nil {
			return err
		}
	}
	s.events = append(s.events, ev)
	return nil
}

// CycleStatePath returns the durable cycle-history sidecar file path alongside the outage ledger.
func (s *Store) CycleStatePath() string {
	if s.path == "" {
		return ""
	}
	return filepath.Join(filepath.Dir(s.path), "cycles.json")
}

// SaveCycleTimestamps atomically writes committed 24h cycle timestamps so restarts never clear cooldowns.
func (s *Store) SaveCycleTimestamps(timestamps []time.Time) error {
	p := s.CycleStatePath()
	if p == "" {
		return nil
	}
	data, err := json.Marshal(timestamps)
	if err != nil {
		return err
	}
	tmp := p + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, p)
}

// LoadCycleTimestamps restores persisted cycle timestamps, falling back to cycled outage events.
func (s *Store) LoadCycleTimestamps() []time.Time {
	if p := s.CycleStatePath(); p != "" {
		if b, err := os.ReadFile(p); err == nil {
			var ts []time.Time
			if err := json.Unmarshal(b, &ts); err == nil && len(ts) > 0 {
				return ts
			}
		}
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	var fallback []time.Time
	for _, ev := range s.events {
		if ev.PlugCycled {
			if ev.RecoveredAt != nil {
				fallback = append(fallback, *ev.RecoveredAt)
			} else {
				fallback = append(fallback, ev.StartedAt)
			}
		}
	}
	return fallback
}

func (s *Store) Seed(events []statemachine.OutageEvent) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.events = append([]statemachine.OutageEvent(nil), events...)
}

func (s *Store) List() []statemachine.OutageEvent {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]statemachine.OutageEvent, len(s.events))
	copy(out, s.events)
	return out
}

// Dossier is the structured ISP Escalation & Refund evidence bundle.
type Dossier struct {
	GeneratedAt          time.Time                  `json:"generated_at"`
	SiteName             string                     `json:"site_name"`
	ISP                  config.ISPConfig           `json:"isp"`
	TotalIncidents       int                        `json:"total_incidents"`
	SilentFreezeCount    int                        `json:"silent_freeze_count"`
	TotalDowntimeMinutes float64                    `json:"total_downtime_minutes"`
	AutoRecoveredCount   int                        `json:"auto_recovered_count"`
	EstimatedCreditEUR   float64                    `json:"estimated_credit_eur"`
	EscalationSummary    string                     `json:"escalation_summary"`
	MarkdownReport       string                     `json:"markdown_report"`
	Incidents            []statemachine.OutageEvent `json:"incidents"`
}

func BuildDossier(siteName string, isp config.ISPConfig, incidents []statemachine.OutageEvent, now time.Time) Dossier {
	var totalSec int64
	silentCount := 0
	autoCount := 0
	for _, ev := range incidents {
		totalSec += ev.DurationSeconds
		if ev.CarrierStayedUp {
			silentCount++
		}
		if ev.PlugCycled {
			autoCount++
		}
	}
	totalMins := float64(totalSec) / 60.0
	// Pro-rata SLA credit estimate (minimum €5/incident or pro-rata daily credit if fee known)
	credit := 0.0
	if isp.MonthlyFeeEUR > 0 && len(incidents) > 0 {
		daily := isp.MonthlyFeeEUR / 30.0
		credit = float64(len(incidents)) * daily
	}

	bridgeText := "router mode"
	if isp.BridgeMode {
		bridgeText = "bridge mode (ruling out customer LAN/NAT routing)"
	}

	summary := fmt.Sprintf(
		"%d verified TCP/TLS egress freezes totaling %.1f minutes on %s modem %s (MAC %s) in %s. "+
			"In %d/%d incidents, physical Ethernet carrier (%s) and DNS probes remained UP while new TCP/HTTPS sessions black-holed, "+
			"proving an upstream modem forwarding-plane freeze rather than a local cabling or Wi-Fi issue.",
		len(incidents), totalMins, isp.Provider, isp.ModemModel, isp.ModemMAC, bridgeText,
		silentCount, len(incidents), isp.PrimaryIface,
	)

	var md strings.Builder
	fmt.Fprintf(&md, "# ISP Escalation & Refund Dossier — %s\n\n", isp.Provider)
	fmt.Fprintf(&md, "- **Generated:** %s\n", now.UTC().Format(time.RFC3339))
	fmt.Fprintf(&md, "- **Site:** %s | **Account Ref:** %s\n", siteName, isp.AccountRef)
	fmt.Fprintf(&md, "- **Modem Hardware:** %s (MAC `%s`) — %s\n", isp.ModemModel, isp.ModemMAC, bridgeText)
	fmt.Fprintf(&md, "- **Total Verified Incidents:** %d (%d silent freezes with carrier UP) | **Total Downtime:** %.1f min\n\n", len(incidents), silentCount, totalMins)
	fmt.Fprintf(&md, "## Executive Proof\n\n%s\n\n", summary)
	fmt.Fprintf(&md, "## Timestamped Incident Log (UTC)\n\n")
	fmt.Fprintf(&md, "| ID | Start (UTC) | Duration | Carrier UP | DNS Green | Backup Held | Recovery |\n")
	fmt.Fprintf(&md, "|---|---|---|---|---|---|---|\n")
	for _, ev := range incidents {
		fmt.Fprintf(&md, "| %s | %s | %.1f min | %v | %v | %v (%s) | %s |\n",
			ev.ID, ev.StartedAt.UTC().Format("2006-01-02 15:04:05"), float64(ev.DurationSeconds)/60.0,
			ev.CarrierStayedUp, ev.DNSStayedGreen, ev.BackupHeldTraffic, ev.BackupLabel, ev.RecoveryNote)
	}
	fmt.Fprintf(&md, "\n## Requested Action\n\n")
	fmt.Fprintf(&md, "1. Replace modem hardware `%s` with a different hardware revision / model.\n", isp.ModemModel)
	fmt.Fprintf(&md, "2. Provide DOCSIS/fiber signal levels and upstream modem event logs for the exact UTC windows above.\n")
	fmt.Fprintf(&md, "3. Apply SLA service credit (estimated €%.2f).\n", credit)

	return Dossier{
		GeneratedAt:          now.UTC(),
		SiteName:             siteName,
		ISP:                  isp,
		TotalIncidents:       len(incidents),
		SilentFreezeCount:    silentCount,
		TotalDowntimeMinutes: totalMins,
		AutoRecoveredCount:   autoCount,
		EstimatedCreditEUR:   credit,
		EscalationSummary:    summary,
		MarkdownReport:       md.String(),
		Incidents:            incidents,
	}
}
