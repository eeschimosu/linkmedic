package api_test

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/eeschimosu/linkmedic/daemon/internal/api"
	"github.com/eeschimosu/linkmedic/daemon/internal/config"
	"github.com/eeschimosu/linkmedic/daemon/internal/ledger"
	"github.com/eeschimosu/linkmedic/daemon/internal/sim"
	"github.com/eeschimosu/linkmedic/daemon/internal/statemachine"
)

func TestEndToEndSimulatedSilentFreezeAndDossierAPI(t *testing.T) {
	cfg := config.DefaultConfig()
	cfg.DryRun = false
	cfg.Plug.Armed = true

	store, err := ledger.NewStore("")
	if err != nil {
		t.Fatal(err)
	}
	simulator := sim.New(cfg, store)
	srv := api.NewServer(cfg, simulator.FSM(), store, simulator, "", "0.2.0-test")
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	// 1. Check initial status
	resp, err := http.Get(ts.URL + "/api/v1/status")
	if err != nil || resp.StatusCode != 200 {
		t.Fatalf("status endpoint failed: %v", err)
	}
	resp.Body.Close()

	// 2. Inject silent freeze across 3 ticks -> must trigger simulated smart-plug cycle!
	body := bytes.NewBufferString(`{"scenario":"silent_freeze","ticks":3}`)
	resp, err = http.Post(ts.URL+"/api/v1/sim/scenario", "application/json", body)
	if err != nil || resp.StatusCode != 200 {
		t.Fatalf("sim scenario failed: %v status=%d", err, resp.StatusCode)
	}
	var simResp struct {
		Decision statemachine.Decision `json:"decision"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&simResp); err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if simResp.Decision.Action != statemachine.ActionCycleExecuted {
		t.Fatalf("expected CYCLE_EXECUTED after 3 silent freeze ticks, got %s (%s)", simResp.Decision.Action, simResp.Decision.Reason)
	}

	// 3. Verify manual cycle without confirm=true is rejected
	resp, err = http.Post(ts.URL+"/api/v1/cycle", "application/json", bytes.NewBufferString(`{"confirm":false}`))
	if err != nil || resp.StatusCode != http.StatusConflict {
		t.Fatalf("expected 409 Conflict for unconfirmed manual cycle, got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// 4. Restore primary WAN -> closes outage and appends to ledger
	resp, err = http.Post(ts.URL+"/api/v1/sim/scenario", "application/json", bytes.NewBufferString(`{"scenario":"healthy","ticks":1}`))
	if err != nil || resp.StatusCode != 200 {
		t.Fatalf("restore healthy failed: %v", err)
	}
	resp.Body.Close()

	// 5. Fetch ISP Escalation Dossier JSON & Markdown
	resp, err = http.Get(ts.URL + "/api/v1/dossier")
	if err != nil || resp.StatusCode != 200 {
		t.Fatalf("dossier endpoint failed: %v", err)
	}
	var dossier ledger.Dossier
	if err := json.NewDecoder(resp.Body).Decode(&dossier); err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if dossier.TotalIncidents < 5 || dossier.SilentFreezeCount < 5 || len(dossier.MarkdownReport) < 200 {
		t.Fatalf("dossier missing silent freeze proof: %+v", dossier)
	}

	mdResp, err := http.Get(ts.URL + "/api/v1/dossier?format=markdown")
	if err != nil || mdResp.StatusCode != 200 {
		t.Fatalf("markdown dossier failed: %v", err)
	}
	mdBytes, _ := io.ReadAll(mdResp.Body)
	mdResp.Body.Close()
	if !strings.Contains(string(mdBytes), "ISP Escalation & Refund Dossier") {
		t.Fatalf("unexpected markdown body: %s", string(mdBytes))
	}

	// 6. Verify Prometheus /metrics exposition format
	metResp, err := http.Get(ts.URL + "/metrics")
	if err != nil || metResp.StatusCode != 200 {
		t.Fatalf("metrics endpoint failed: %v", err)
	}
	metBytes, _ := io.ReadAll(metResp.Body)
	metResp.Body.Close()
	if !strings.Contains(string(metBytes), "linkmedic_router_sla_lie_active") || !strings.Contains(string(metBytes), "linkmedic_cycles_24h") {
		t.Fatalf("unexpected metrics body: %s", string(metBytes))
	}
}

func TestAPIAuthAndOriginGuards(t *testing.T) {
	cfg := config.DefaultConfig()
	store, _ := ledger.NewStore("")
	// nil simulator -> /api/v1/sim/scenario must NOT be exposed (404)!
	fsm := statemachine.New(cfg.Hysteresis, cfg.ISP, nil, false, true, nil)
	srv := api.NewServer(cfg, fsm, store, nil, "secret-token-42", "0.2.0-test")
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	// 1. Unauthenticated GET /api/v1/status -> 401
	resp, err := http.Get(ts.URL + "/api/v1/status")
	if err != nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d (%v)", resp.StatusCode, err)
	}
	resp.Body.Close()

	// 2. Wrong bearer token -> 401
	req, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/v1/status", nil)
	req.Header.Set("Authorization", "Bearer wrong-token")
	resp, err = http.DefaultClient.Do(req)
	if err != nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 with wrong token, got %d (%v)", resp.StatusCode, err)
	}
	resp.Body.Close()

	// 3. Valid bearer token -> 200
	req, _ = http.NewRequest(http.MethodGet, ts.URL+"/api/v1/status", nil)
	req.Header.Set("Authorization", "Bearer secret-token-42")
	resp, err = http.DefaultClient.Do(req)
	if err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 with valid token, got %d (%v)", resp.StatusCode, err)
	}
	resp.Body.Close()

	// 4. Cross-origin browser request (CSRF attempt) -> 403 Forbidden
	req, _ = http.NewRequest(http.MethodPost, ts.URL+"/api/v1/cycle", bytes.NewBufferString(`{"confirm":true}`))
	req.Header.Set("Origin", "https://evil.example")
	req.Header.Set("Authorization", "Bearer secret-token-42")
	resp, err = http.DefaultClient.Do(req)
	if err != nil || resp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for cross-origin browser request, got %d (%v)", resp.StatusCode, err)
	}
	resp.Body.Close()

	// 5. Simulator route is NOT exposed when simulator == nil -> 404
	req, _ = http.NewRequest(http.MethodPost, ts.URL+"/api/v1/sim/scenario", bytes.NewBufferString(`{"scenario":"silent_freeze"}`))
	req.Header.Set("Authorization", "Bearer secret-token-42")
	req.Header.Set("Content-Type", "application/json")
	resp, err = http.DefaultClient.Do(req)
	if err != nil || resp.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 for disabled sim route, got %d (%v)", resp.StatusCode, err)
	}
	resp.Body.Close()

	// 6. DNS rebinding Host header guard -> 403 Forbidden
	req, _ = http.NewRequest(http.MethodGet, ts.URL+"/api/v1/status", nil)
	req.Host = "attacker.example"
	req.Header.Set("Authorization", "Bearer secret-token-42")
	resp, err = http.DefaultClient.Do(req)
	if err != nil || resp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for disallowed Host header, got %d (%v)", resp.StatusCode, err)
	}
	resp.Body.Close()

	// 7. POST mutation without application/json Content-Type -> 415 Unsupported Media Type
	req, _ = http.NewRequest(http.MethodPost, ts.URL+"/api/v1/arm", bytes.NewBufferString(`{"armed":true}`))
	req.Header.Set("Authorization", "Bearer secret-token-42")
	req.Header.Set("Content-Type", "text/plain")
	resp, err = http.DefaultClient.Do(req)
	if err != nil || resp.StatusCode != http.StatusUnsupportedMediaType {
		t.Fatalf("expected 415 for non-JSON POST, got %d (%v)", resp.StatusCode, err)
	}
	resp.Body.Close()
}
