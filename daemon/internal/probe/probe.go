package probe

import (
	"context"
	"crypto/tls"
	"net"
	"sync"
	"time"
)

// EndpointResult captures a single brand-new TCP+TLS handshake attempt.
// Unlike long-lived ICMP pings, a fresh TCP+TLS handshake immediately exposes
// silent NAT/bridge-mode forwarding freezes.
type EndpointResult struct {
	Endpoint  string `json:"endpoint"`
	OK        bool   `json:"ok"`
	LatencyMS int64  `json:"latency_ms"`
	Error     string `json:"error,omitempty"`
}

// Snapshot is the complete telemetry reading from one watchdog probe tick.
type Snapshot struct {
	Timestamp           time.Time        `json:"timestamp"`
	PrimaryCarrierKnown bool             `json:"primary_carrier_known"`
	PrimaryCarrierUp    bool             `json:"primary_carrier_up"`
	PrimaryDNSOK        bool             `json:"primary_dns_ok"`
	PrimaryDNSMS        int64            `json:"primary_dns_ms"`
	TCPPassed           int              `json:"tcp_passed"`
	TCPTotal            int              `json:"tcp_total"`
	TCPHealthy          bool             `json:"tcp_healthy"`
	AvgLatencyMS        int64            `json:"avg_latency_ms"`
	ActiveWAN           string           `json:"active_wan"` // "primary", "backup", "unknown", "none"
	BackupHealthy       bool             `json:"backup_healthy"`
	BackupLatencyMS     int64            `json:"backup_latency_ms"`
	WANSLADrifted       bool             `json:"wan_sla_drifted"`
	Endpoints           []EndpointResult `json:"endpoints"`
}

// SilentFreezeDetected returns true when physical link and/or DNS look green
// (which fools standard router WAN SLA checks), yet brand-new TCP/TLS flows fail.
func (s Snapshot) SilentFreezeDetected() bool {
	if s.TCPHealthy {
		return false
	}
	if s.PrimaryCarrierKnown {
		return s.PrimaryCarrierUp
	}
	return s.PrimaryCarrierUp || s.PrimaryDNSOK
}

// Prober performs one probe cycle.
type Prober interface {
	Probe(ctx context.Context) Snapshot
}

// LiveProber executes concurrent fresh TCP+TLS handshakes and UDP DNS checks.
type LiveProber struct {
	Endpoints    []string
	DNSTargets   []string
	Timeout      time.Duration
	MinSuccesses int
}

func NewLiveProber(endpoints, dnsTargets []string, timeout time.Duration, minSuccesses int) *LiveProber {
	return &LiveProber{
		Endpoints:    endpoints,
		DNSTargets:   dnsTargets,
		Timeout:      timeout,
		MinSuccesses: minSuccesses,
	}
}

func (p *LiveProber) Probe(ctx context.Context) Snapshot {
	now := time.Now().UTC()
	results := make([]EndpointResult, len(p.Endpoints))

	var wg sync.WaitGroup
	for i, ep := range p.Endpoints {
		wg.Add(1)
		go func(idx int, target string) {
			defer wg.Done()
			results[idx] = probeTCPTLS(ctx, target, p.Timeout)
		}(i, ep)
	}

	dnsOK, dnsMS := probeDNSAny(ctx, p.DNSTargets, p.Timeout)
	wg.Wait()

	passed := 0
	var totalMS int64
	for _, r := range results {
		if r.OK {
			passed++
			totalMS += r.LatencyMS
		}
	}
	var avgMS int64
	if passed > 0 {
		avgMS = totalMS / int64(passed)
	}

	return Snapshot{
		Timestamp:           now,
		PrimaryCarrierKnown: false, // Only true when a gateway reader (e.g. UniFi) measures link state
		PrimaryCarrierUp:    false,
		PrimaryDNSOK:        dnsOK,
		PrimaryDNSMS:        dnsMS,
		TCPPassed:           passed,
		TCPTotal:            len(results),
		TCPHealthy:          passed >= p.MinSuccesses,
		AvgLatencyMS:        avgMS,
		ActiveWAN:           "primary",
		BackupHealthy:       false,
		Endpoints:           results,
	}
}

func probeTCPTLS(ctx context.Context, addr string, timeout time.Duration) EndpointResult {
	start := time.Now()
	dialer := &net.Dialer{Timeout: timeout}
	ctxTimeout, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	rawConn, err := dialer.DialContext(ctxTimeout, "tcp", addr)
	if err != nil {
		return EndpointResult{
			Endpoint:  addr,
			OK:        false,
			LatencyMS: time.Since(start).Milliseconds(),
			Error:     err.Error(),
		}
	}
	defer rawConn.Close()

	host, _, _ := net.SplitHostPort(addr)
	// Standard certificate verification (including IP SAN verification for 1.1.1.1, 8.8.8.8, 9.9.9.9)
	// prevents captive portals or MITM redirects from fooling the liveness probe.
	tlsConn := tls.Client(rawConn, &tls.Config{
		ServerName: host,
		MinVersion: tls.VersionTLS12,
	})
	_ = tlsConn.SetDeadline(time.Now().Add(timeout))
	if err := tlsConn.HandshakeContext(ctxTimeout); err != nil {
		return EndpointResult{
			Endpoint:  addr,
			OK:        false,
			LatencyMS: time.Since(start).Milliseconds(),
			Error:     err.Error(),
		}
	}
	_ = tlsConn.Close()
	return EndpointResult{
		Endpoint:  addr,
		OK:        true,
		LatencyMS: time.Since(start).Milliseconds(),
	}
}

// probeDNSAny queries all configured DNS targets concurrently and returns on the first success.
func probeDNSAny(ctx context.Context, targets []string, timeout time.Duration) (bool, int64) {
	if len(targets) == 0 {
		return false, 0
	}
	type dnsRes struct {
		ok bool
		ms int64
	}
	raceCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	ch := make(chan dnsRes, len(targets))
	for _, target := range targets {
		go func(t string) {
			start := time.Now()
			r := &net.Resolver{
				PreferGo: true,
				Dial: func(ctx context.Context, network, address string) (net.Conn, error) {
					d := net.Dialer{Timeout: timeout}
					return d.DialContext(ctx, "udp", t)
				},
			}
			_, err := r.LookupHost(raceCtx, "cloudflare.com")
			if err == nil {
				ch <- dnsRes{ok: true, ms: time.Since(start).Milliseconds()}
			} else {
				ch <- dnsRes{ok: false, ms: 0}
			}
		}(target)
	}

	for i := 0; i < len(targets); i++ {
		res := <-ch
		if res.ok {
			cancel()
			return true, res.ms
		}
	}
	return false, 0
}
