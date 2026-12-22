package unifi_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/eeschimosu/linkmedic/daemon/internal/unifi"
)

func TestHTTPReaderDetectsWANSLADrift(t *testing.T) {
	dir := t.TempDir()
	keyPath := filepath.Join(dir, "unifi.key")
	_ = os.WriteFile(keyPath, []byte("unifi-ro-key"), 0o600)

	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-API-Key") != "unifi-ro-key" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/proxy/network/api/s/default/stat/health":
			_, _ = w.Write([]byte(`{"data":[{"subsystem":"wan","status":"ok","wan_ip":"203.0.113.10","gw_name":"UCG Ultra","uptime_stats":{"WAN2":{"latency_average":29}}}]}`))
		case "/proxy/network/api/s/default/rest/networkconf":
			// Simulates the real Dec 19 bug: saving WAN in UniFi UI clears wan_sla to ""
			_, _ = w.Write([]byte(`{"data":[{"purpose":"wan","wan_networkgroup":"WAN","wan_sla":""}]}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer ts.Close()

	reader := &unifi.HTTPReader{
		BaseURL:        ts.URL,
		Site:           "default",
		APIKeyFile:     keyPath,
		PrimaryIface:   "eth3",
		BackupIface:    "eth4",
		BackupLabel:    "Starlink",
		ExpectedWANSLA: "example-wan-sla-600s",
		Client:         ts.Client(),
	}
	st, err := reader.ReadWANStatus(context.Background())
	if err != nil {
		t.Fatalf("ReadWANStatus failed: %v", err)
	}
	if !st.WANSLADrifted {
		t.Fatalf("expected WANSLADrifted=true when UniFi clears wan_sla, got %+v", st)
	}
	if !st.BackupHealthy || st.BackupLatencyMS != 29 || st.GatewayName != "UCG Ultra" {
		t.Fatalf("unexpected parsed WANStatus: %+v", st)
	}
}
