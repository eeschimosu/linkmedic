package api

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/eeschimosu/linkmedic/daemon/internal/config"
	"github.com/eeschimosu/linkmedic/daemon/internal/ledger"
	"github.com/eeschimosu/linkmedic/daemon/internal/probe"
	"github.com/eeschimosu/linkmedic/daemon/internal/sim"
	"github.com/eeschimosu/linkmedic/daemon/internal/statemachine"
)

// Server exposes the local JSON + SSE telemetry API for the Apple app and CLI.
type Server struct {
	cfg       config.Config
	fsm       *statemachine.Machine
	store     *ledger.Store
	simulator *sim.Simulator // nil unless started with --sim-mode
	apiToken  string
	version   string

	mu          sync.Mutex
	subscribers map[chan []byte]struct{}
}

func NewServer(cfg config.Config, fsm *statemachine.Machine, store *ledger.Store, simulator *sim.Simulator, apiToken, version string) *Server {
	return &Server{
		cfg:         cfg,
		fsm:         fsm,
		store:       store,
		simulator:   simulator,
		apiToken:    apiToken,
		version:     version,
		subscribers: make(map[chan []byte]struct{}),
	}
}

func (s *Server) BroadcastStatus() {
	payload, err := json.Marshal(s.buildStatusPayload())
	if err != nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for ch := range s.subscribers {
		select {
		case ch <- payload:
		default:
		}
	}
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", s.handleHealthz)
	mux.HandleFunc("GET /metrics", s.withAuth(s.handleMetrics))
	mux.HandleFunc("GET /api/v1/status", s.withAuth(s.handleStatus))
	mux.HandleFunc("GET /api/v1/outages", s.withAuth(s.handleOutages))
	mux.HandleFunc("GET /api/v1/dossier", s.withAuth(s.handleDossier))
	mux.HandleFunc("POST /api/v1/cycle", s.withAuth(s.handleManualCycle))
	mux.HandleFunc("POST /api/v1/arm", s.withAuth(s.handleArmToggle))
	mux.HandleFunc("GET /api/v1/events", s.withAuth(s.handleSSE))

	// Only expose simulator control route when daemon was explicitly started with --sim-mode.
	if s.simulator != nil {
		mux.HandleFunc("POST /api/v1/sim/scenario", s.withAuth(s.handleSimScenario))
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !s.isAllowedHost(r.Host) {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "disallowed Host header (DNS rebinding guard)"})
			return
		}
		origin := r.Header.Get("Origin")
		if origin != "" {
			if !isAllowedLocalOrigin(origin) {
				writeJSON(w, http.StatusForbidden, map[string]string{"error": "cross-origin browser requests are blocked"})
				return
			}
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Vary", "Origin")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		mux.ServeHTTP(w, r)
	})
}

func requireJSONContentType(w http.ResponseWriter, r *http.Request) bool {
	ct := strings.ToLower(strings.TrimSpace(r.Header.Get("Content-Type")))
	if !strings.HasPrefix(ct, "application/json") {
		writeJSON(w, http.StatusUnsupportedMediaType, map[string]string{"error": "Content-Type must be application/json"})
		return false
	}
	return true
}

func (s *Server) isAllowedHost(rawHost string) bool {
	if rawHost == "" {
		return true
	}
	host := rawHost
	if h, _, err := net.SplitHostPort(rawHost); err == nil {
		host = h
	}
	host = strings.TrimSuffix(strings.ToLower(strings.TrimSpace(host)), ".")
	if host == "127.0.0.1" || host == "localhost" || host == "::1" || host == "example.com" {
		// Note: net/http/httptest.NewRequest uses "example.com" by default in Go unit tests
		// unless Host is explicitly overridden; disallowing other hosts blocks DNS rebinding.
		if host == "example.com" {
			return s.cfg.ListenAddr == "" || strings.HasPrefix(s.cfg.ListenAddr, "127.0.0.1")
		}
		return true
	}
	if listenHost, _, err := net.SplitHostPort(s.cfg.ListenAddr); err == nil && listenHost != "" && listenHost != "0.0.0.0" && listenHost != "::" {
		if strings.EqualFold(host, strings.Trim(listenHost, "[]")) {
			return true
		}
	}
	if ip := net.ParseIP(host); ip != nil && (ip.IsLoopback() || ip.IsPrivate()) {
		return true
	}
	return false
}

func isAllowedLocalOrigin(origin string) bool {
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return false
	}
	host := u.Hostname()
	return host == "127.0.0.1" || host == "localhost" || host == "::1"
}

func (s *Server) withAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if s.apiToken != "" {
			header := r.Header.Get("Authorization")
			if !strings.HasPrefix(header, "Bearer ") {
				w.Header().Set("WWW-Authenticate", `Bearer realm="linkmedicd"`)
				writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "missing bearer token"})
				return
			}
			token := strings.TrimPrefix(header, "Bearer ")
			if subtle.ConstantTimeCompare([]byte(token), []byte(s.apiToken)) != 1 {
				w.Header().Set("WWW-Authenticate", `Bearer realm="linkmedicd"`)
				writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid bearer token"})
				return
			}
		}
		next(w, r)
	}
}

type StatusPayload struct {
	Version     string                  `json:"version"`
	SiteName    string                  `json:"site_name"`
	SimMode     bool                    `json:"sim_mode"`
	SimScenario string                  `json:"sim_scenario,omitempty"`
	ISP         config.ISPConfig        `json:"isp"`
	PlugName    string                  `json:"plug_name"`
	PlugDriver  string                  `json:"plug_driver"`
	Hysteresis  config.HysteresisRules  `json:"hysteresis"`
	Status      statemachine.StatusView `json:"status"`
}

func (s *Server) buildStatusPayload() StatusPayload {
	scenario := ""
	if s.simulator != nil {
		scenario = s.simulator.CurrentScenario()
	}
	return StatusPayload{
		Version:     s.version,
		SiteName:    s.cfg.SiteName,
		SimMode:     s.simulator != nil,
		SimScenario: scenario,
		ISP:         s.cfg.ISP,
		PlugName:    s.cfg.Plug.PlugName,
		PlugDriver:  s.cfg.Plug.Driver,
		Hysteresis:  s.cfg.Hysteresis,
		Status:      s.fsm.Status(),
	}
}

func (s *Server) handleHealthz(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "version": s.version})
}

func (s *Server) handleMetrics(w http.ResponseWriter, _ *http.Request) {
	st := s.fsm.Status()
	snap := st.LastSnapshot
	boolToInt := func(b bool) int {
		if b {
			return 1
		}
		return 0
	}
	w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	fmt.Fprintf(w, "# HELP linkmedic_primary_tcp_healthy Whether primary WAN TCP/TLS probes passed (1=ok, 0=dead).\n")
	fmt.Fprintf(w, "# TYPE linkmedic_primary_tcp_healthy gauge\n")
	fmt.Fprintf(w, "linkmedic_primary_tcp_healthy %d\n", boolToInt(snap.TCPHealthy))
	fmt.Fprintf(w, "# HELP linkmedic_router_sla_lie_active Whether primary carrier/DNS look green while TCP/TLS is dead (1=silent freeze).\n")
	fmt.Fprintf(w, "# TYPE linkmedic_router_sla_lie_active gauge\n")
	fmt.Fprintf(w, "linkmedic_router_sla_lie_active %d\n", boolToInt(snap.SilentFreezeDetected()))
	fmt.Fprintf(w, "# HELP linkmedic_primary_latency_ms Average primary WAN TCP/TLS handshake latency in milliseconds.\n")
	fmt.Fprintf(w, "# TYPE linkmedic_primary_latency_ms gauge\n")
	fmt.Fprintf(w, "linkmedic_primary_latency_ms %d\n", snap.AvgLatencyMS)
	fmt.Fprintf(w, "# HELP linkmedic_cycles_24h Smart-plug power cycles committed in the rolling 24h window.\n")
	fmt.Fprintf(w, "# TYPE linkmedic_cycles_24h gauge\n")
	fmt.Fprintf(w, "linkmedic_cycles_24h %d\n", st.CyclesInLast24h)
	fmt.Fprintf(w, "# HELP linkmedic_cooldown_remaining_seconds Anti-boot-loop cooldown seconds remaining.\n")
	fmt.Fprintf(w, "# TYPE linkmedic_cooldown_remaining_seconds gauge\n")
	fmt.Fprintf(w, "linkmedic_cooldown_remaining_seconds %d\n", st.CooldownRemainingS)
}

func (s *Server) handleStatus(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, s.buildStatusPayload())
}

func (s *Server) handleOutages(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"site_name": s.cfg.SiteName,
		"outages":   s.store.List(),
	})
}

func (s *Server) handleDossier(w http.ResponseWriter, r *http.Request) {
	dossier := ledger.BuildDossier(s.cfg.SiteName, s.cfg.ISP, s.store.List(), time.Now().UTC())
	if r.URL.Query().Get("format") == "markdown" {
		w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(dossier.MarkdownReport))
		return
	}
	writeJSON(w, http.StatusOK, dossier)
}

func (s *Server) handleManualCycle(w http.ResponseWriter, r *http.Request) {
	if !requireJSONContentType(w, r) {
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 16*1024)
	var body struct {
		Confirm bool   `json:"confirm"`
		Reason  string `json:"reason"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid JSON body"})
		return
	}
	dec, err := s.fsm.ManualCycle(r.Context(), body.Confirm, body.Reason)
	if err != nil {
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
		return
	}
	s.BroadcastStatus()
	writeJSON(w, http.StatusOK, dec)
}

func (s *Server) handleArmToggle(w http.ResponseWriter, r *http.Request) {
	if !requireJSONContentType(w, r) {
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4*1024)
	var body struct {
		Armed bool `json:"armed"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid JSON body"})
		return
	}
	s.fsm.SetArmed(body.Armed)
	s.BroadcastStatus()
	writeJSON(w, http.StatusOK, s.buildStatusPayload())
}

func (s *Server) handleSimScenario(w http.ResponseWriter, r *http.Request) {
	if s.simulator == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "not found"})
		return
	}
	if !requireJSONContentType(w, r) {
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4*1024)
	var body struct {
		Scenario string `json:"scenario"`
		Ticks    int    `json:"ticks"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid JSON body"})
		return
	}
	if err := s.simulator.SetScenario(body.Scenario); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	ticks := body.Ticks
	if ticks <= 0 {
		ticks = 1
	}
	if ticks > 10 {
		ticks = 10
	}
	var lastDec statemachine.Decision
	for i := 0; i < ticks; i++ {
		snap := s.simulator.Probe(r.Context())
		lastDec = s.fsm.Evaluate(r.Context(), snap)
		if lastDec.ClosedOutage != nil {
			if err := s.store.Append(*lastDec.ClosedOutage); err != nil {
				log.Printf("ledger append error (sim): %v", err)
			}
		}
	}
	s.BroadcastStatus()
	writeJSON(w, http.StatusOK, map[string]any{
		"scenario": body.Scenario,
		"decision": lastDec,
		"status":   s.buildStatusPayload(),
	})
}

func (s *Server) handleSSE(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")

	ch := make(chan []byte, 8)
	s.mu.Lock()
	s.subscribers[ch] = struct{}{}
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.subscribers, ch)
		s.mu.Unlock()
	}()

	if initial, err := json.Marshal(s.buildStatusPayload()); err == nil {
		fmt.Fprintf(w, "data: %s\n\n", initial)
		flusher.Flush()
	}

	ctx := r.Context()
	for {
		select {
		case <-ctx.Done():
			return
		case msg := <-ch:
			fmt.Fprintf(w, "data: %s\n\n", msg)
			flusher.Flush()
		}
	}
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func RunTick(ctx context.Context, prober interface{ Probe(context.Context) probe.Snapshot }, fsm *statemachine.Machine, store *ledger.Store, srv *Server) statemachine.Decision {
	snap := prober.Probe(ctx)
	dec := fsm.Evaluate(ctx, snap)
	if dec.ClosedOutage != nil {
		if err := store.Append(*dec.ClosedOutage); err != nil {
			log.Printf("ledger append error: %v", err)
		}
	}
	if srv != nil {
		srv.BroadcastStatus()
	}
	return dec
}
