package ledger_test

import (
	"path/filepath"
	"testing"
	"time"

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
