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

// Store manages the append-only outages.jsonl forensic ledger and durable cycles.json sidecar.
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

func atomicWriteSynced(path string, data []byte) error {
	tmp := path + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	if _, err := f.Write(data); err != nil {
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
	return os.Rename(tmp, path)
}

// SaveCycleTimestamps atomically writes committed 24h cycle timestamps so restarts never clear cooldowns.
func (s *Store) SaveCycleTimestamps(timestamps []time.Time) error {
	return s.SaveCycleState(statemachine.CycleState{Timestamps: timestamps})
}

// SaveCycleState atomically persists full anti-boot-loop state (timestamps, manual gap, boot grace, on_owed) with fsync.
func (s *Store) SaveCycleState(state statemachine.CycleState) error {
	p := s.CycleStatePath()
	if p == "" {
		return nil
	}
	data, err := json.Marshal(state)
	if err != nil {
		return err
	}
	return atomicWriteSynced(p, data)
}

// SetOnOwed persists or clears the durable power-restore marker for Homey device mode.
func (s *Store) SetOnOwed(owed bool) error {
	st, err := s.LoadCycleStateStrict()
	if err != nil && !os.IsNotExist(err) {
		st = statemachine.CycleState{}
	}
	st.OnOwed = owed
	return s.SaveCycleState(st)
}

// LoadCycleStateStrict restores persisted CycleState, returning an error if cycles.json exists but is corrupt.
func (s *Store) LoadCycleStateStrict() (statemachine.CycleState, error) {
	if p := s.CycleStatePath(); p != "" {
		b, err := os.ReadFile(p)
		if err == nil {
			trimmed := strings.TrimSpace(string(b))
			if trimmed == "" {
				return statemachine.CycleState{}, fmt.Errorf("corrupt %s: file is empty", p)
			}
			// Support legacy []time.Time array format as well as CycleState object.
			if strings.HasPrefix(trimmed, "[") {
				var ts []time.Time
				if err := json.Unmarshal(b, &ts); err != nil {
					return statemachine.CycleState{}, fmt.Errorf("corrupt %s: %w", p, err)
				}
				return statemachine.CycleState{Timestamps: ts}, nil
			}
			var cs statemachine.CycleState
			if err := json.Unmarshal(b, &cs); err != nil {
				return statemachine.CycleState{}, fmt.Errorf("corrupt %s: %w", p, err)
			}
			return cs, nil
		} else if !os.IsNotExist(err) {
			return statemachine.CycleState{}, err
		}
	}

	// Fallback to cycled outage events when cycles.json does not yet exist.
	s.mu.RLock()
	defer s.mu.RUnlock()
	var fallback []time.Time
	for _, ev := range s.events {
		if ev.PlugCycled && !ev.PlugDryRun {
			if ev.RecoveredAt != nil {
				fallback = append(fallback, *ev.RecoveredAt)
			} else {
				fallback = append(fallback, ev.StartedAt)
			}
		}
	}
	return statemachine.CycleState{Timestamps: fallback}, nil
}

// LoadCycleTimestamps restores persisted cycle timestamps, falling back to cycled outage events.
func (s *Store) LoadCycleTimestamps() []time.Time {
	cs, err := s.LoadCycleStateStrict()
	if err != nil {
		return nil
	}
	return cs.Timestamps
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
	verifiedCount := 0
	silentCount := 0
	autoCount := 0
	impactedDays := make(map[string]struct{})

	for _, ev := range incidents {
		// Exclude manual operator restarts and dry-run rehearsals from ISP outage claims & SLA credit.
		if ev.Kind == "manual_cycle" || ev.PlugDryRun {
			continue
		}
		verifiedCount++
		totalSec += ev.DurationSeconds
		impactedDays[ev.StartedAt.UTC().Format("2006-01-02")] = struct{}{}
		// Count a confirmed silent freeze ONLY when both carrier and DNS were measured UP.
		if ev.CarrierStayedUp && ev.DNSStayedGreen {
			silentCount++
		}
		if ev.PlugCycled {
			autoCount++
		}
	}
	totalMins := float64(totalSec) / 60.0
	// Pro-rata daily SLA credit counted per distinct UTC calendar day impacted (never double-counted).
	credit := 0.0
	if isp.MonthlyFeeEUR > 0 && len(impactedDays) > 0 {
		daily := isp.MonthlyFeeEUR / 30.0
		credit = float64(len(impactedDays)) * daily
	}

	provider := isp.Provider
	if provider == "" {
		provider = "Unconfigured ISP"
	}
	modem := isp.ModemModel
	if modem == "" {
		modem = "Unconfigured Modem"
	}
	mac := isp.ModemMAC
	if mac == "" {
		mac = "Not set"
	}
	account := isp.AccountRef
	if account == "" {
		account = "Not set"
	}
	iface := isp.PrimaryIface
	if iface == "" {
		iface = "primary WAN"
	}
	bridgeText := "router mode"
	if isp.BridgeMode {
		bridgeText = "bridge mode (ruling out customer LAN/NAT routing)"
	}

	var summary string
	if verifiedCount == 0 {
		summary = fmt.Sprintf(
			"No verified ISP outage incidents are recorded for %s (%s). Manual test cycles and dry-run events are excluded from ISP claims.",
			provider, modem,
		)
	} else {
		summary = fmt.Sprintf(
			"%d verified TCP/TLS egress outage(s) totaling %.1f minutes across %d day(s) on %s modem %s (MAC %s) in %s. "+
				"In %d/%d incidents, both physical Ethernet carrier (%s) and DNS probes remained UP while new TCP/HTTPS sessions black-holed.",
			verifiedCount, totalMins, len(impactedDays), provider, modem, mac, bridgeText,
			silentCount, verifiedCount, iface,
		)
	}

	var md strings.Builder
	fmt.Fprintf(&md, "# ISP Escalation & Refund Dossier — %s\n\n", provider)
	fmt.Fprintf(&md, "- **Generated:** %s\n", now.UTC().Format(time.RFC3339))
	fmt.Fprintf(&md, "- **Site:** %s | **Account Ref:** %s\n", siteName, account)
	fmt.Fprintf(&md, "- **Modem Hardware:** %s (MAC `%s`) — %s\n", modem, mac, bridgeText)
	fmt.Fprintf(&md, "- **Verified Incidents:** %d (%d confirmed silent freezes with carrier+DNS UP) | **Total Downtime:** %.1f min\n\n", verifiedCount, silentCount, totalMins)
	fmt.Fprintf(&md, "## Executive Proof\n\n%s\n\n", summary)
	fmt.Fprintf(&md, "## Timestamped Incident Log (UTC)\n\n")
	fmt.Fprintf(&md, "| ID | Start (UTC) | Duration | Kind | Carrier | DNS | Backup Held | Recovery |\n")
	fmt.Fprintf(&md, "|---|---|---|---|---|---|---|---|\n")
	for _, ev := range incidents {
		carrierLabel := "unknown"
		if ev.CarrierMeasured || ev.CarrierStayedUp {
			if ev.CarrierStayedUp {
				carrierLabel = "UP"
			} else {
				carrierLabel = "DOWN"
			}
		}
		dnsLabel := "FAIL"
		if ev.DNSStayedGreen {
			dnsLabel = "UP"
		}
		note := ev.RecoveryNote
		if ev.PlugDryRun && !strings.Contains(note, "DRY-RUN") {
			note = "[DRY-RUN] " + note
		}
		fmt.Fprintf(&md, "| %s | %s | %.1f min | %s | %s | %s | %v (%s) | %s |\n",
			ev.ID, ev.StartedAt.UTC().Format("2006-01-02 15:04:05"), float64(ev.DurationSeconds)/60.0,
			ev.Kind, carrierLabel, dnsLabel, ev.BackupHeldTraffic, ev.BackupLabel, note)
	}
	if verifiedCount > 0 {
		fmt.Fprintf(&md, "\n## Requested Action\n\n")
		fmt.Fprintf(&md, "1. Replace modem hardware `%s` with a different hardware revision / model.\n", modem)
		fmt.Fprintf(&md, "2. Provide DOCSIS/fiber signal levels and upstream modem event logs for the exact UTC windows above.\n")
		if credit > 0 {
			fmt.Fprintf(&md, "3. Apply illustrative SLA service credit (estimated €%.2f across %d impacted day(s)).\n", credit, len(impactedDays))
		}
	}

	return Dossier{
		GeneratedAt:          now.UTC(),
		SiteName:             siteName,
		ISP:                  isp,
		TotalIncidents:       verifiedCount,
		SilentFreezeCount:    silentCount,
		TotalDowntimeMinutes: totalMins,
		AutoRecoveredCount:   autoCount,
		EstimatedCreditEUR:   credit,
		EscalationSummary:    summary,
		MarkdownReport:       md.String(),
		Incidents:            incidents,
	}
}
