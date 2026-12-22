package plug_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/eeschimosu/linkmedic/daemon/internal/plug"
)

func TestShellyDriverSendsHardwareToggleAfter(t *testing.T) {
	var received map[string]any
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/rpc/Switch.Set" || r.Method != http.MethodPost {
			t.Errorf("unexpected request: %s %s", r.Method, r.URL.Path)
		}
		_ = json.NewDecoder(r.Body).Decode(&received)
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"was_on":true}`))
	}))
	defer ts.Close()

	drv := &plug.ShellyDriver{
		BaseURL:  ts.URL,
		SwitchID: 0,
		PlugName: "Test Shelly Plug S",
		Client:   ts.Client(),
	}
	res, err := drv.Cycle(context.Background(), 30*time.Second)
	if err != nil {
		t.Fatalf("Shelly Cycle failed: %v", err)
	}
	if res.Driver != "shelly" || received["on"] != false || received["toggle_after"] != float64(30) {
		t.Fatalf("unexpected Shelly payload=%+v res=%+v", received, res)
	}
}

func TestHomeyFlowDriverUsesBearerToken(t *testing.T) {
	dir := t.TempDir()
	tokPath := filepath.Join(dir, "homey.token")
	_ = os.WriteFile(tokPath, []byte("test-local-token-xyz\n"), 0o600)

	var gotAuth, gotPath string
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		gotPath = r.URL.Path
		w.WriteHeader(http.StatusOK)
	}))
	defer ts.Close()

	drv := &plug.HomeyDriver{
		BaseURL:   ts.URL,
		TargetID:  "flow-123",
		Kind:      "flow",
		TokenFile: tokPath,
		PlugName:  "Homey Modem Flow",
		Client:    ts.Client(),
	}
	if _, err := drv.Cycle(context.Background(), 30*time.Second); err != nil {
		t.Fatalf("Homey flow cycle failed: %v", err)
	}
	if gotAuth != "Bearer test-local-token-xyz" || gotPath != "/api/manager/flow/flow/flow-123/trigger" {
		t.Fatalf("unexpected Homey call auth=%q path=%q", gotAuth, gotPath)
	}
}

func TestDryRunWrapperMakesZeroNetworkCalls(t *testing.T) {
	called := false
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		called = true
		w.WriteHeader(http.StatusOK)
	}))
	defer ts.Close()

	inner := &plug.ShellyDriver{BaseURL: ts.URL, SwitchID: 0, PlugName: "Live Shelly", Client: ts.Client()}
	safe := &plug.DryRunWrapper{Inner: inner, DryRun: true, Plug: "Live Shelly"}

	res, err := safe.Cycle(context.Background(), 30*time.Second)
	if err != nil {
		t.Fatalf("dry-run failed: %v", err)
	}
	if called || !res.DryRun {
		t.Fatalf("dry-run MUST NEVER invoke inner driver: called=%v dryRun=%v", called, res.DryRun)
	}
}

func TestDialRefusedClassifiedAsPreSendUnreachable(t *testing.T) {
	// Closed local port guarantees connection refused before any HTTP bytes are sent
	ts := httptest.NewServer(http.NotFoundHandler())
	closedURL := ts.URL
	ts.Close()

	drv := &plug.ShellyDriver{BaseURL: closedURL, SwitchID: 0, PlugName: "Unreachable Shelly"}
	_, err := drv.Cycle(context.Background(), 30*time.Second)
	if err == nil {
		t.Fatal("expected error against closed port")
	}
	if !plug.IsPreSendUnreachable(err) {
		t.Fatalf("expected PRE_SEND_UNREACHABLE error class, got: %v", err)
	}
}
