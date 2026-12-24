package ledger_test

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/eeschimosu/linkmedic/daemon/internal/config"
	"github.com/eeschimosu/linkmedic/daemon/internal/ledger"
	"github.com/eeschimosu/linkmedic/daemon/internal/statemachine"
)

func TestAppendFailureDoesNotPolluteInMemoryLedger(t *testing.T) {
	badPath := filepath.Join(t.TempDir(), "missing-subdir", "outages.jsonl")
	store, err := ledger.NewStore(badPath)
	if err != nil {
		t.Fatalf("NewStore failed: %v", err)
	}
	err = store.Append(statemachine.OutageEvent{
		ID:        "OUT-FAIL-001",
		StartedAt: time.Now().UTC(),
	})
	if err == nil {
		t.Fatal("expected Append error on unwritable path")
	}
	if got := len(store.List()); got != 0 {
		t.Fatalf("expected 0 in-memory events after failed disk write, got %d", got)
	}
}

func TestCycleTimestampsPersistAtomicallyAcrossRestarts(t *testing.T) {
	dir := t.TempDir()
	ledgerPath := filepath.Join(dir, "outages.jsonl")
	store1, err := ledger.NewStore(ledgerPath)
	if err != nil {
		t.Fatal(err)
	}
	t1 := time.Date(2026, 12, 21, 14, 0, 0, 0, time.UTC)
	t2 := time.Date(2026, 12, 21, 16, 30, 0, 0, time.UTC)
	if err := store1.SaveCycleTimestamps([]time.Time{t1, t2}); err != nil {
		t.Fatalf("SaveCycleTimestamps failed: %v", err)
	}

	store2, err := ledger.NewStore(ledgerPath)
	if err != nil {
		t.Fatal(err)
	}
	loaded := store2.LoadCycleTimestamps()
	if len(loaded) != 2 || !loaded[0].Equal(t1) || !loaded[1].Equal(t2) {
		t.Fatalf("unexpected restored cycle timestamps: %+v", loaded)
	}
}

func TestCorruptCyclesFileReturnsErrorAndDossierExcludesDryRunAndManual(t *testing.T) {
	dir := t.TempDir()
	ledgerPath := filepath.Join(dir, "outages.jsonl")
	store, err := ledger.NewStore(ledgerPath)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(store.CycleStatePath(), []byte("{not-json"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := store.LoadCycleStateStrict(); err == nil {
		t.Fatal("expected error for corrupt cycles.json")
	}

	now := time.Date(2026, 12, 22, 12, 0, 0, 0, time.UTC)
	events := []statemachine.OutageEvent{
		{ID: "OUT-1", StartedAt: now.Add(-2 * time.Hour), DurationSeconds: 600, Kind: "silent_bridge_freeze", CarrierMeasured: true, CarrierStayedUp: true, DNSStayedGreen: true, PlugCycled: true},
		{ID: "OUT-2", StartedAt: now.Add(-1 * time.Hour), DurationSeconds: 300, Kind: "silent_bridge_freeze", CarrierMeasured: true, CarrierStayedUp: true, DNSStayedGreen: false, PlugCycled: false},
		{ID: "OUT-3", StartedAt: now.Add(-30 * time.Minute), DurationSeconds: 180, Kind: "manual_cycle", CarrierStayedUp: true, DNSStayedGreen: true, PlugCycled: true},
		{ID: "OUT-4", StartedAt: now.Add(-15 * time.Minute), DurationSeconds: 200, Kind: "silent_bridge_freeze", CarrierStayedUp: true, DNSStayedGreen: true, PlugCycled: true, PlugDryRun: true},
	}
	isp := config.SampleISPConfig()
	dossier := ledger.BuildDossier("Test Site", isp, events, now)
	if dossier.TotalIncidents != 2 {
		t.Fatalf("expected 2 verified incidents (excluding manual & dry-run), got %d", dossier.TotalIncidents)
	}
	if dossier.SilentFreezeCount != 1 {
		t.Fatalf("expected 1 silent freeze (requiring BOTH carrier+DNS UP), got %d", dossier.SilentFreezeCount)
	}
	// Both OUT-1 and OUT-2 occurred on the same UTC calendar day -> 1 day credit, not 2!
	wantCredit := isp.MonthlyFeeEUR / 30.0
	if dossier.EstimatedCreditEUR < wantCredit-0.01 || dossier.EstimatedCreditEUR > wantCredit+0.01 {
		t.Fatalf("expected single-day credit %.2f, got %.2f", wantCredit, dossier.EstimatedCreditEUR)
	}
}
