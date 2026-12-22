package unifi

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
)

// WANStatus captures the UniFi gateway dual-WAN state (e.g. UCG Ultra eth3/eth4).
type WANStatus struct {
	GatewayName      string `json:"gateway_name"`
	PrimaryInterface string `json:"primary_interface"`
	PrimaryCarrierUp bool   `json:"primary_carrier_up"`
	PrimaryPublicIP  string `json:"primary_public_ip,omitempty"`
	BackupInterface  string `json:"backup_interface"`
	BackupLabel      string `json:"backup_label"`
	BackupHealthy    bool   `json:"backup_healthy"`
	BackupLatencyMS  int64  `json:"backup_latency_ms"`
	ActiveWAN        string `json:"active_wan"` // "primary", "backup", "none"
	WANSLAConfigured string `json:"wan_sla_configured,omitempty"`
	WANSLADrifted    bool   `json:"wan_sla_drifted"`
}

// Reader retrieves current WAN interface state from a UniFi gateway or mock.
type Reader interface {
	ReadWANStatus(ctx context.Context) (WANStatus, error)
}

// HTTPReader queries the local UniFi Network API (strictly read-only GET).
type HTTPReader struct {
	BaseURL        string
	Site           string
	APIKeyFile     string
	PrimaryIface   string
	BackupIface    string
	BackupLabel    string
	ExpectedWANSLA string
	Client         *http.Client
}

func (r *HTTPReader) ReadWANStatus(ctx context.Context) (WANStatus, error) {
	keyBytes, err := os.ReadFile(r.APIKeyFile)
	if err != nil {
		return WANStatus{}, fmt.Errorf("read unifi api key: %w", err)
	}
	apiKey := strings.TrimSpace(string(keyBytes))
	client := r.Client
	if client == nil {
		client = &http.Client{
			Timeout: 6 * time.Second,
			Transport: &http.Transport{
				TLSClientConfig: &tls.Config{InsecureSkipVerify: true}, // Local UniFi self-signed cert
			},
		}
	}

	base := strings.TrimRight(r.BaseURL, "/")
	healthURL := fmt.Sprintf("%s/proxy/network/api/s/%s/stat/health", base, r.Site)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, healthURL, nil)
	if err != nil {
		return WANStatus{}, err
	}
	req.Header.Set("X-API-Key", apiKey)

	resp, err := client.Do(req)
	if err != nil {
		return WANStatus{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return WANStatus{}, fmt.Errorf("unifi health API HTTP %d", resp.StatusCode)
	}

	var payload struct {
		Data []struct {
			Subsystem    string `json:"subsystem"`
			Status       string `json:"status"`
			WanIP        string `json:"wan_ip"`
			GwName       string `json:"gw_name"`
			Gateways     []string `json:"gateways"`
			UptimeStats  map[string]struct {
				LatencyAvg float64 `json:"latency_average"`
			} `json:"uptime_stats"`
		} `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return WANStatus{}, err
	}

	status := WANStatus{
		GatewayName:      "UniFi Gateway",
		PrimaryInterface: r.PrimaryIface,
		PrimaryCarrierUp: true,
		BackupInterface:  r.BackupIface,
		BackupLabel:      r.BackupLabel,
		BackupHealthy:    false,
		ActiveWAN:        "primary",
	}
	for _, entry := range payload.Data {
		switch entry.Subsystem {
		case "wan":
			if entry.GwName != "" {
				status.GatewayName = entry.GwName
			}
			status.PrimaryPublicIP = entry.WanIP
			if entry.Status != "ok" {
				status.PrimaryCarrierUp = false
				status.ActiveWAN = "backup"
			}
			if wan2Stats, ok := entry.UptimeStats["WAN2"]; ok {
				status.BackupHealthy = true
				status.BackupLatencyMS = int64(wan2Stats.LatencyAvg)
			}
		case "wan2":
			status.BackupHealthy = entry.Status == "ok"
		}
	}

	// Read-only WAN SLA drift check: UniFi UI edits silently clear wan_sla back to "".
	if r.ExpectedWANSLA != "" {
		if slaID, ok := r.readPrimaryWANSLA(ctx, client, base, apiKey); ok {
			status.WANSLAConfigured = slaID
			status.WANSLADrifted = slaID != r.ExpectedWANSLA
		}
	}

	return status, nil
}

func (r *HTTPReader) readPrimaryWANSLA(ctx context.Context, client *http.Client, base, apiKey string) (string, bool) {
	confURL := fmt.Sprintf("%s/proxy/network/api/s/%s/rest/networkconf", base, r.Site)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, confURL, nil)
	if err != nil {
		return "", false
	}
	req.Header.Set("X-API-Key", apiKey)
	resp, err := client.Do(req)
	if err != nil {
		return "", false
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return "", false
	}
	var conf struct {
		Data []struct {
			Purpose      string `json:"purpose"`
			WanNetwork   string `json:"wan_networkgroup"`
			WanSLA       string `json:"wan_sla"`
		} `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&conf); err != nil {
		return "", false
	}
	for _, netConf := range conf.Data {
		if netConf.Purpose == "wan" && (netConf.WanNetwork == "WAN" || netConf.WanNetwork == "") {
			return netConf.WanSLA, true
		}
	}
	return "", false
}

// MockReader simulates a UniFi Cloud Gateway Ultra with Telenet eth3 + Starlink eth4.
type MockReader struct {
	mu     sync.RWMutex
	status WANStatus
}

func NewMockReader(primaryIface, backupIface, backupLabel string) *MockReader {
	return &MockReader{
		status: WANStatus{
			GatewayName:      "UCG Ultra (Simulated)",
			PrimaryInterface: primaryIface,
			PrimaryCarrierUp: true,
			PrimaryPublicIP:  "203.0.113.10",
			BackupInterface:  backupIface,
			BackupLabel:      backupLabel,
			BackupHealthy:    true,
			BackupLatencyMS:  28,
			ActiveWAN:        "primary",
			WANSLAConfigured: "example-wan-sla-600s",
			WANSLADrifted:    false,
		},
	}
}

func (m *MockReader) ReadWANStatus(_ context.Context) (WANStatus, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.status, nil
}

func (m *MockReader) SetStatus(fn func(*WANStatus)) {
	m.mu.Lock()
	defer m.mu.Unlock()
	fn(&m.status)
}
