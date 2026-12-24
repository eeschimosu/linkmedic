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

func TestHomeyDeviceModeNeverReturnsPreSendErrorAfterOffAndRestoresOnCancel(t *testing.T) {
	var calls []bool
	var beforeCalls, afterCalls int
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Value bool `json:"value"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		calls = append(calls, body.Value)
		w.WriteHeader(http.StatusOK)
	}))
	defer ts.Close()

	ctx, cancel := context.WithCancel(context.Background())
	drv := &plug.HomeyDriver{
		BaseURL:          ts.URL,
		TargetID:         "dev-1",
		Kind:             "device",
		PlugName:         "Homey Direct Plug",
		Client:           ts.Client(),
		RestoreRetryWait: 5 * time.Millisecond,
		OnBeforePowerOff: func() error { beforeCalls++; return nil },
		OnAfterPowerOn:   func() error { afterCalls++; return nil },
	}
	go func() {
		time.Sleep(25 * time.Millisecond)
		cancel()
	}()
	_, err := drv.Cycle(ctx, 2*time.Second)
	if err == nil {
		t.Fatal("expected error when canceled mid-cycle")
	}
	if plug.IsPreSendUnreachable(err) {
		t.Fatalf("must NEVER classify post-OFF cancel as PRE_SEND_UNREACHABLE: %v", err)
	}
	if len(calls) < 2 || calls[0] != false || calls[len(calls)-1] != true {
		t.Fatalf("expected OFF followed by guaranteed ON restore on cancel, got calls=%v", calls)
	}
	if beforeCalls != 1 || afterCalls != 1 {
		t.Fatalf("expected on_owed marker set & cleared once, got before=%d after=%d", beforeCalls, afterCalls)
	}
}

func TestHomeyDeviceModeOnFailureClassifiedPostSendUncertain(t *testing.T) {
	var ts *httptest.Server
	ts = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		// Immediately close server after OFF so ON dial fails with connection refused!
		go ts.Close()
	}))

	drv := &plug.HomeyDriver{
		BaseURL:          ts.URL,
		TargetID:         "dev-2",
		Kind:             "device",
		PlugName:         "Homey Direct Plug",
		Client:           ts.Client(),
		RestoreRetryWait: 5 * time.Millisecond,
	}
	_, err := drv.Cycle(context.Background(), 20*time.Millisecond)
	if err == nil {
		t.Fatal("expected ON failure error")
	}
	if plug.IsPreSendUnreachable(err) {
		t.Fatalf("CRITICAL: ON dial error after OFF MUST NOT be PRE_SEND_UNREACHABLE: %v", err)
	}
}
