package plug

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"
)

// ErrorClass distinguishes pre-send transport errors (which MUST NOT burn
// the outage's cooldown or 24h cycle budget) from post-send/timeout errors
// where the smart plug may already have received the cut command.
type ErrorClass string

const (
	ErrClassNone               ErrorClass = ""
	ErrClassPreSendUnreachable ErrorClass = "PRE_SEND_UNREACHABLE"
	ErrClassPostSendUncertain  ErrorClass = "POST_SEND_UNCERTAIN"
	ErrClassRejected           ErrorClass = "REJECTED"
)

type CycleError struct {
	Class ErrorClass
	Err   error
}

func (e *CycleError) Error() string {
	return fmt.Sprintf("%s: %v", e.Class, e.Err)
}

func (e *CycleError) Unwrap() error { return e.Err }

func IsPreSendUnreachable(err error) bool {
	var ce *CycleError
	if errors.As(err, &ce) {
		return ce.Class == ErrClassPreSendUnreachable
	}
	return false
}

// CycleResult records what the smart plug actually did (or simulated).
type CycleResult struct {
	Driver      string        `json:"driver"`
	PlugName    string        `json:"plug_name"`
	DryRun      bool          `json:"dry_run"`
	OffDuration time.Duration `json:"off_duration"`
	PowerWatts  float64       `json:"power_watts,omitempty"`
	Message     string        `json:"message"`
}

// Driver abstracts Homey Pro, Shelly Gen2/3, TP-Link/Matter, and Mock plugs.
type Driver interface {
	Name() string
	Cycle(ctx context.Context, offDuration time.Duration) (CycleResult, error)
}

// DryRunWrapper guarantees no real relay command is ever transmitted when dryRun is true.
type DryRunWrapper struct {
	Inner  Driver
	DryRun bool
	Plug   string
}

func (d *DryRunWrapper) Name() string {
	if d.Inner != nil {
		return d.Inner.Name()
	}
	return "dry-run"
}

func (d *DryRunWrapper) Cycle(ctx context.Context, offDuration time.Duration) (CycleResult, error) {
	if d.DryRun {
		return CycleResult{
			Driver:      d.Name(),
			PlugName:    d.Plug,
			DryRun:      true,
			OffDuration: offDuration,
			Message:     fmt.Sprintf("[DRY-RUN] Would power-cycle %q via %s (OFF %s -> ON)", d.Plug, d.Name(), offDuration),
		}, nil
	}
	return d.Inner.Cycle(ctx, offDuration)
}

// classifyHTTPError separates pre-send TCP dial / DNS / connection-refused errors
// from post-send read timeouts where the plug may have executed the command.
func classifyHTTPError(err error) *CycleError {
	var netErr *net.OpError
	if errors.As(err, &netErr) && netErr.Op == "dial" {
		return &CycleError{Class: ErrClassPreSendUnreachable, Err: err}
	}
	var dnsErr *net.DNSError
	if errors.As(err, &dnsErr) {
		return &CycleError{Class: ErrClassPreSendUnreachable, Err: err}
	}
	var urlErr *url.Error
	if errors.As(err, &urlErr) && strings.Contains(urlErr.Err.Error(), "connection refused") {
		return &CycleError{Class: ErrClassPreSendUnreachable, Err: err}
	}
	return &CycleError{Class: ErrClassPostSendUncertain, Err: err}
}

func readTokenFile(path string) (string, error) {
	if path == "" {
		return "", nil
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(string(b)), nil
}

// HomeyDriver triggers a local Homey Pro flow (preferred: off -> 30s -> on
// runs natively inside Homey so even if LAN drops, the modem turns back ON!)
// or toggles a Homey device capability directly.
type HomeyDriver struct {
	BaseURL   string
	TargetID  string
	Kind      string // "flow" or "device"
	TokenFile string
	PlugName  string
	Client    *http.Client
}

func (h *HomeyDriver) Name() string { return "homey" }

func (h *HomeyDriver) Cycle(ctx context.Context, offDuration time.Duration) (CycleResult, error) {
	token, err := readTokenFile(h.TokenFile)
	if err != nil {
		return CycleResult{}, &CycleError{Class: ErrClassPreSendUnreachable, Err: fmt.Errorf("read homey token: %w", err)}
	}
	client := h.Client
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}
	base := strings.TrimRight(h.BaseURL, "/")
	if h.Kind == "" || h.Kind == "flow" {
		endpoint := fmt.Sprintf("%s/api/manager/flow/flow/%s/trigger", base, h.TargetID)
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, nil)
		if err != nil {
			return CycleResult{}, &CycleError{Class: ErrClassPreSendUnreachable, Err: err}
		}
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		resp, err := client.Do(req)
		if err != nil {
			return CycleResult{}, classifyHTTPError(err)
		}
		defer resp.Body.Close()
		if resp.StatusCode >= 400 {
			return CycleResult{}, &CycleError{Class: ErrClassRejected, Err: fmt.Errorf("homey flow trigger HTTP %d", resp.StatusCode)}
		}
		return CycleResult{
			Driver:      "homey",
			PlugName:    h.PlugName,
			OffDuration: offDuration,
			Message:     fmt.Sprintf("Triggered Homey flow %s (off -> %s -> on)", h.TargetID, offDuration),
		}, nil
	}

	// Device direct toggle fallback
	if err := h.setDeviceOnOff(ctx, client, base, token, false); err != nil {
		return CycleResult{}, err
	}
	select {
	case <-ctx.Done():
		// Always attempt to turn power back on before exiting!
		restoreCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		_ = h.setDeviceOnOff(restoreCtx, client, base, token, true)
		cancel()
		return CycleResult{}, &CycleError{Class: ErrClassPostSendUncertain, Err: ctx.Err()}
	case <-time.After(offDuration):
	}
	if err := h.setDeviceOnOff(ctx, client, base, token, true); err != nil {
		return CycleResult{}, err
	}
	return CycleResult{
		Driver:      "homey",
		PlugName:    h.PlugName,
		OffDuration: offDuration,
		Message:     fmt.Sprintf("Cycled Homey device %s (OFF %s -> ON)", h.TargetID, offDuration),
	}, nil
}

func (h *HomeyDriver) setDeviceOnOff(ctx context.Context, client *http.Client, base, token string, on bool) error {
	endpoint := fmt.Sprintf("%s/api/manager/devices/device/%s/capability/onoff", base, h.TargetID)
	payload, _ := json.Marshal(map[string]bool{"value": on})
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, endpoint, bytes.NewReader(payload))
	if err != nil {
		return &CycleError{Class: ErrClassPreSendUnreachable, Err: err}
	}
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := client.Do(req)
	if err != nil {
		return classifyHTTPError(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return &CycleError{Class: ErrClassRejected, Err: fmt.Errorf("homey device onoff=%v HTTP %d", on, resp.StatusCode)}
	}
	return nil
}

// ShellyDriver uses Shelly Gen2/Gen3 local RPC Switch.Set with `toggle_after`.
// Because `toggle_after` runs in the Shelly plug's own firmware timer, the modem
// is guaranteed to power back ON even if the host running linkmedicd crashes.
type ShellyDriver struct {
	BaseURL  string
	SwitchID int
	PlugName string
	Client   *http.Client
}

func (s *ShellyDriver) Name() string { return "shelly" }

func (s *ShellyDriver) Cycle(ctx context.Context, offDuration time.Duration) (CycleResult, error) {
	client := s.Client
	if client == nil {
		client = &http.Client{Timeout: 8 * time.Second}
	}
	base := strings.TrimRight(s.BaseURL, "/")
	body, _ := json.Marshal(map[string]any{
		"id":           s.SwitchID,
		"on":           false,
		"toggle_after": int(offDuration.Seconds()),
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/rpc/Switch.Set", bytes.NewReader(body))
	if err != nil {
		return CycleResult{}, &CycleError{Class: ErrClassPreSendUnreachable, Err: err}
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return CycleResult{}, classifyHTTPError(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return CycleResult{}, &CycleError{Class: ErrClassRejected, Err: fmt.Errorf("shelly Switch.Set HTTP %d", resp.StatusCode)}
	}
	return CycleResult{
		Driver:      "shelly",
		PlugName:    s.PlugName,
		OffDuration: offDuration,
		Message:     fmt.Sprintf("Shelly Switch.%d OFF with firmware toggle_after=%ds", s.SwitchID, int(offDuration.Seconds())),
	}, nil
}

// TPLinkMatterDriver invokes a local Matter / Kasa / Tapo bridge webhook that
// performs a timed off -> on power cycle on the configured outlet ID.
type TPLinkMatterDriver struct {
	BaseURL   string
	TargetID  string
	TokenFile string
	PlugName  string
	Client    *http.Client
}

func (t *TPLinkMatterDriver) Name() string { return "tplink_matter" }

func (t *TPLinkMatterDriver) Cycle(ctx context.Context, offDuration time.Duration) (CycleResult, error) {
	token, err := readTokenFile(t.TokenFile)
	if err != nil {
		return CycleResult{}, &CycleError{Class: ErrClassPreSendUnreachable, Err: err}
	}
	client := t.Client
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}
	body, _ := json.Marshal(map[string]any{
		"target_id":   t.TargetID,
		"off_seconds": int(offDuration.Seconds()),
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(t.BaseURL, "/")+"/cycle", bytes.NewReader(body))
	if err != nil {
		return CycleResult{}, &CycleError{Class: ErrClassPreSendUnreachable, Err: err}
	}
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := client.Do(req)
	if err != nil {
		return CycleResult{}, classifyHTTPError(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return CycleResult{}, &CycleError{Class: ErrClassRejected, Err: fmt.Errorf("tplink_matter bridge HTTP %d", resp.StatusCode)}
	}
	return CycleResult{
		Driver:      "tplink_matter",
		PlugName:    t.PlugName,
		OffDuration: offDuration,
		Message:     fmt.Sprintf("Matter/TP-Link bridge cycled %s (OFF %s -> ON)", t.TargetID, offDuration),
	}, nil
}

// MockDriver provides a thread-safe deterministic smart-plug simulator for tests
// and offline demos (zero real hardware calls).
type MockDriver struct {
	mu           sync.Mutex
	PlugName     string
	CycleCount   int
	NextErr      error
	OnCycle      func(offDuration time.Duration)
	PowerWatts   float64
	LastCycleAt  time.Time
}

func NewMockDriver(name string) *MockDriver {
	return &MockDriver{
		PlugName:   name,
		PowerWatts: 13.7, // Matches real Fibaro wall plug reading on Telenet F@ST3896LG-TN
	}
}

func (m *MockDriver) Name() string { return "mock" }

func (m *MockDriver) SetNextError(err error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.NextErr = err
}

func (m *MockDriver) Cycles() int {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.CycleCount
}

func (m *MockDriver) Cycle(_ context.Context, offDuration time.Duration) (CycleResult, error) {
	m.mu.Lock()
	err := m.NextErr
	m.NextErr = nil
	if err != nil {
		m.mu.Unlock()
		return CycleResult{}, err
	}
	m.CycleCount++
	m.LastCycleAt = time.Now().UTC()
	cb := m.OnCycle
	watts := m.PowerWatts
	name := m.PlugName
	m.mu.Unlock()

	if cb != nil {
		cb(offDuration)
	}
	return CycleResult{
		Driver:      "mock",
		PlugName:    name,
		DryRun:      false,
		OffDuration: offDuration,
		PowerWatts:  watts,
		Message:     fmt.Sprintf("Simulated power cycle on %q (%.1f W -> 0 W for %s -> restored)", name, watts, offDuration),
	}, nil
}
