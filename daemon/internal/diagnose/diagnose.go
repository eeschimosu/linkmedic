// Package diagnose answers one question about an address that will not load:
// is it the site, or is it your line? It resolves the name, follows every
// redirect, reads the certificate chain each server presents, and compares the
// result with fresh connections to well-known servers.
package diagnose

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"strings"
	"syscall"
	"time"

	"github.com/eeschimosu/linkmedic/daemon/internal/probe"
)

const maxHops = 10

type Level string

const (
	OK   Level = "ok"
	Info Level = "info"
	Warn Level = "warn"
	Fail Level = "fail"
)

type Options struct {
	Timeout  time.Duration // per request
	WarnDays int           // warn when a certificate has fewer days left
	Line     probe.Prober  // nil skips the comparison with reference servers
	RootCAs  *x509.CertPool
	Agent    string
}

type Report struct {
	Target    string    `json:"target"`
	CheckedAt time.Time `json:"checked_at"`
	Vantage   string    `json:"vantage"`
	Verdict   Level     `json:"verdict"`
	Headline  string    `json:"headline"`
	Checks    []Check   `json:"checks"`
	DNS       DNS       `json:"dns"`
	Hops      []Hop     `json:"hops"`
	Line      *Line     `json:"line,omitempty"`
}

type Check struct {
	ID     string `json:"id"`
	Label  string `json:"label"`
	Level  Level  `json:"level"`
	Detail string `json:"detail"`
}

type DNS struct {
	Host      string   `json:"host"`
	CNAME     string   `json:"cname,omitempty"`
	Addresses []string `json:"addresses"`
	MS        int64    `json:"ms"`
	Error     string   `json:"error,omitempty"`
}

type Hop struct {
	URL      string `json:"url"`
	Status   int    `json:"status,omitempty"`
	Location string `json:"location,omitempty"`
	MS       int64  `json:"ms"`
	HSTS     bool   `json:"hsts"`
	TLS      *TLS   `json:"tls,omitempty"`
	Error    string `json:"error,omitempty"`
}

type TLS struct {
	Version string `json:"version,omitempty"`
	Trusted bool   `json:"trusted"`
	Error   string `json:"error,omitempty"`
	// Incomplete: trusted here, but only because this system found a certificate the server forgot to send.
	Incomplete bool   `json:"incomplete,omitempty"`
	Chain      []Cert `json:"chain"`
}

type Cert struct {
	Subject  string    `json:"subject"`
	Issuer   string    `json:"issuer"`
	NotAfter time.Time `json:"not_after"`
	DaysLeft int       `json:"days_left"`
}

// Line is the state of the connection the check runs on.
type Line struct {
	State  string `json:"state"` // "ok", "frozen" or "offline"
	Passed int    `json:"passed"`
	Total  int    `json:"total"`
	DNSOK  bool   `json:"dns_ok"`
	MS     int64  `json:"avg_ms"`
}

// ParseTarget accepts "example.com" as well as a full http(s) URL.
func ParseTarget(raw string) (*url.URL, error) {
	s := strings.TrimSpace(raw)
	if !strings.Contains(s, "://") {
		s = "https://" + s
	}
	u, err := url.Parse(s)
	if err != nil {
		return nil, fmt.Errorf("%q is not a web address", raw)
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return nil, fmt.Errorf("%q: only http and https addresses can be checked", raw)
	}
	if u.Hostname() == "" {
		return nil, fmt.Errorf("%q has no host name", raw)
	}
	u.User = nil
	u.Fragment = ""
	if u.Path == "" {
		u.Path = "/"
	}
	return u, nil
}

// Run checks one address. It never returns an error for a broken site: the
// breakage is the report.
func Run(ctx context.Context, target *url.URL, opt Options) Report {
	r := Report{
		Target:    target.String(),
		CheckedAt: time.Now().UTC().Truncate(time.Second),
		Vantage:   "this machine",
		Hops:      []Hop{},
	}
	lineCh := make(chan *Line, 1)
	go func() { lineCh <- measureLine(ctx, opt.Line) }()

	r.DNS = lookup(ctx, target.Hostname(), opt.Timeout)
	loop := false
	if r.DNS.Error == "" {
		r.Hops, loop = follow(ctx, target, opt)
	}
	r.Line = <-lineCh
	r.Checks = assess(r, loop, opt.WarnDays)
	r.Verdict, r.Headline = conclude(r)
	return r
}

func measureLine(ctx context.Context, p probe.Prober) *Line {
	if p == nil {
		return nil
	}
	s := p.Probe(ctx)
	l := &Line{State: "ok", Passed: s.TCPPassed, Total: s.TCPTotal, DNSOK: s.PrimaryDNSOK, MS: s.AvgLatencyMS}
	if !s.TCPHealthy {
		l.State = "offline"
		if s.PrimaryDNSOK {
			l.State = "frozen"
		}
	}
	return l
}

func lookup(ctx context.Context, host string, timeout time.Duration) DNS {
	d := DNS{Host: host, Addresses: []string{}}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	start := time.Now()
	addrs, err := net.DefaultResolver.LookupIPAddr(ctx, host)
	d.MS = time.Since(start).Milliseconds()
	if err != nil {
		var dnsErr *net.DNSError
		if errors.As(err, &dnsErr) && dnsErr.IsNotFound {
			d.Error = "this name does not exist"
		} else {
			d.Error = "the lookup failed (" + err.Error() + ")"
		}
		return d
	}
	for _, a := range addrs {
		d.Addresses = append(d.Addresses, a.String())
	}
	if net.ParseIP(host) == nil {
		if cname, err := net.DefaultResolver.LookupCNAME(ctx, host); err == nil {
			if cname = strings.TrimSuffix(cname, "."); !strings.EqualFold(cname, host) {
				d.CNAME = cname
			}
		}
	}
	return d
}

func follow(ctx context.Context, target *url.URL, opt Options) (hops []Hop, loop bool) {
	jar, _ := cookiejar.New(nil) // some sites redirect to themselves until a cookie comes back
	client := &http.Client{
		Transport: &http.Transport{
			DisableKeepAlives:   true, // every hop must prove it can open a new connection
			ForceAttemptHTTP2:   true,
			TLSHandshakeTimeout: opt.Timeout,
			TLSClientConfig:     &tls.Config{MinVersion: tls.VersionTLS12, RootCAs: opt.RootCAs},
		},
		Jar:           jar,
		Timeout:       opt.Timeout,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	hops = []Hop{}
	current := target
	for len(hops) < maxHops {
		hop, next := visit(ctx, client, current, opt.Agent)
		hops = append(hops, hop)
		if next == nil {
			return hops, false
		}
		current = next
	}
	return hops, true
}

func visit(ctx context.Context, client *http.Client, u *url.URL, agent string) (Hop, *url.URL) {
	hop := Hop{URL: u.String()}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		hop.Error = err.Error()
		return hop, nil
	}
	req.Header.Set("User-Agent", agent)
	req.Header.Set("Accept", "text/html,*/*;q=0.8")

	start := time.Now()
	resp, err := client.Do(req)
	hop.MS = time.Since(start).Milliseconds()
	if err != nil {
		var certErr *tls.CertificateVerificationError
		if errors.As(err, &certErr) {
			hop.TLS = &TLS{Error: certReason(certErr), Chain: describeChain(certErr.UnverifiedCertificates)}
			hop.Error = "the connection stops at the certificate"
			return hop, nil
		}
		hop.Error = plainError(err)
		return hop, nil
	}
	defer resp.Body.Close()
	_, _ = io.CopyN(io.Discard, resp.Body, 1)

	hop.Status = resp.StatusCode
	hop.HSTS = u.Scheme == "https" && resp.Header.Get("Strict-Transport-Security") != ""
	if resp.TLS != nil {
		hop.TLS = &TLS{
			Version: tls.VersionName(resp.TLS.Version),
			Trusted: true,
			Chain:   describeChain(resp.TLS.PeerCertificates),
		}
		// A server may leave out the root, never an intermediate.
		if v := resp.TLS.VerifiedChains; len(v) > 0 && len(v[0]) > len(resp.TLS.PeerCertificates)+1 {
			hop.TLS.Incomplete = true
		}
	}
	if resp.StatusCode < 300 || resp.StatusCode > 399 {
		return hop, nil
	}
	loc, err := resp.Location()
	if err != nil {
		return hop, nil
	}
	hop.Location = loc.String()
	if loc.Scheme != "http" && loc.Scheme != "https" {
		hop.Error = "it redirects to an address that is not a web page"
		return hop, nil
	}
	return hop, loc
}

func certReason(e *tls.CertificateVerificationError) string {
	var invalid x509.CertificateInvalidError
	if errors.As(e.Err, &invalid) && invalid.Reason == x509.Expired && len(e.UnverifiedCertificates) > 0 {
		for _, c := range e.UnverifiedCertificates {
			if time.Now().After(c.NotAfter) {
				return "expired on " + c.NotAfter.UTC().Format("2006-01-02")
			}
		}
		return "not valid until " + e.UnverifiedCertificates[0].NotBefore.UTC().Format("2006-01-02")
	}
	var unknown x509.UnknownAuthorityError
	if errors.As(e.Err, &unknown) {
		return "signed by an authority this machine does not trust"
	}
	return strings.TrimPrefix(e.Err.Error(), "x509: ")
}

func plainError(err error) string {
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return "no answer before the time limit"
	}
	// Raw socket errors print this machine's own address, which does not belong in a report people share.
	switch {
	case errors.Is(err, syscall.ECONNREFUSED):
		return "the server refused the connection"
	case errors.Is(err, syscall.ECONNRESET), errors.Is(err, io.EOF):
		return "the server dropped the connection"
	}
	var dnsErr *net.DNSError
	if errors.As(err, &dnsErr) {
		return dnsErr.Name + " does not resolve"
	}
	var opErr *net.OpError
	if errors.As(err, &opErr) {
		return opErr.Err.Error()
	}
	var urlErr *url.Error
	if errors.As(err, &urlErr) {
		return urlErr.Err.Error()
	}
	return err.Error()
}

func describeChain(certs []*x509.Certificate) []Cert {
	out := make([]Cert, 0, len(certs))
	for _, c := range certs {
		out = append(out, Cert{
			Subject:  displayName(c.Subject.CommonName, c.DNSNames, c.Subject.Organization),
			Issuer:   displayName(c.Issuer.CommonName, nil, c.Issuer.Organization),
			NotAfter: c.NotAfter.UTC(),
			DaysLeft: daysUntil(c.NotAfter),
		})
	}
	return out
}

func displayName(cn string, dnsNames, org []string) string {
	switch {
	case cn != "":
		return cn
	case len(dnsNames) > 0:
		return dnsNames[0]
	case len(org) > 0:
		return org[0]
	}
	return "unnamed"
}

func daysUntil(t time.Time) int {
	h := time.Until(t).Hours()
	if h < 0 {
		return int(h/24) - 1
	}
	return int(h / 24)
}

func assess(r Report, loop bool, warnDays int) []Check {
	checks := []Check{dnsCheck(r.DNS)}
	if len(r.Hops) == 0 {
		return checks
	}
	last := r.Hops[len(r.Hops)-1]
	checks = append(checks, redirectCheck(r.Hops, loop), certCheck(r.Hops, warnDays))
	if loop {
		return checks
	}
	checks = append(checks, answerCheck(last))
	if last.Status > 0 && last.TLS != nil {
		if last.HSTS {
			checks = append(checks, Check{"hsts", "HTTPS only", OK, "Browsers are told to always use HTTPS (HSTS)."})
		} else {
			checks = append(checks, Check{"hsts", "HTTPS only", Info, "No HSTS header, so a first visit can still start on plain HTTP."})
		}
	}
	return checks
}

func dnsCheck(d DNS) Check {
	if d.Error != "" {
		return Check{"dns", "Name lookup", Fail, upperFirst(d.Error) + "."}
	}
	return Check{"dns", "Name lookup", OK, fmt.Sprintf("%s in %d ms.", plural(len(d.Addresses), "address", "addresses"), d.MS)}
}

func redirectCheck(hops []Hop, loop bool) Check {
	c := Check{ID: "redirects", Label: "Redirects", Level: OK, Detail: "None."}
	if loop {
		c.Level, c.Detail = Fail, fmt.Sprintf("Still redirecting after %d requests, so the page never opens.", len(hops))
		return c
	}
	n := len(hops) - 1
	for i := range n {
		if strings.HasPrefix(hops[i].URL, "https:") && strings.HasPrefix(hops[i+1].URL, "http:") {
			c.Level, c.Detail = Warn, "Drops from HTTPS to plain HTTP along the way."
			return c
		}
	}
	switch {
	case n > 2:
		c.Level, c.Detail = Warn, fmt.Sprintf("%d redirects before the page. Each one adds a round trip.", n)
	case n > 0:
		c.Detail = fmt.Sprintf("%s, ends at %s", plural(n, "redirect", "redirects"), hops[n].URL)
	}
	return c
}

func certCheck(hops []Hop, warnDays int) Check {
	c := Check{ID: "certificate", Label: "Certificate"}
	soonest, name, incomplete := 0, "", false
	for _, h := range hops {
		if h.TLS == nil {
			continue
		}
		incomplete = incomplete || h.TLS.Incomplete
		if !h.TLS.Trusted {
			c.Level, c.Detail = Fail, upperFirst(h.TLS.Error)+"."
			return c
		}
		// Only the site's own certificate: servers often still send an old, expired cross-signature
		// further up the chain, and clients ignore it.
		if own := h.TLS.Chain; len(own) > 0 && (name == "" || own[0].DaysLeft < soonest) {
			soonest, name = own[0].DaysLeft, own[0].Subject
		}
	}
	last := hops[len(hops)-1]
	switch {
	case last.Error == "" && strings.HasPrefix(last.URL, "http:"):
		c.Level, c.Detail = Warn, "The page is served over plain HTTP, without encryption."
	case name == "":
		c.Level, c.Detail = Info, "Not read, because no secure connection was opened."
	case incomplete:
		c.Level, c.Detail = Warn, "The server leaves out an intermediate certificate. Browsers often fill the gap; curl, phones and CI jobs may refuse."
	case soonest < warnDays:
		c.Level, c.Detail = Warn, fmt.Sprintf("%s expires in %s.", name, plural(soonest, "day", "days"))
	default:
		c.Level, c.Detail = OK, fmt.Sprintf("Trusted. %s expires in %s.", name, plural(soonest, "day", "days"))
	}
	return c
}

func answerCheck(h Hop) Check {
	c := Check{ID: "answer", Label: "Answer", Level: OK}
	switch {
	case h.Error != "":
		c.Level, c.Detail = Fail, upperFirst(h.Error)+"."
	// 999 and the like are not server faults: LinkedIn uses it to turn automated checks away.
	case h.Status >= 500 && h.Status < 600, h.Status == http.StatusNotFound, h.Status == http.StatusGone:
		c.Level, c.Detail = Fail, fmt.Sprintf("HTTP %d after %d ms.", h.Status, h.MS)
	case h.Status >= 400:
		c.Level, c.Detail = Warn, fmt.Sprintf("HTTP %d. The server is up but refused this request. Some sites block automated checks.", h.Status)
	case h.MS > 2000:
		c.Level, c.Detail = Warn, fmt.Sprintf("HTTP %d, but slow: %d ms.", h.Status, h.MS)
	default:
		c.Detail = fmt.Sprintf("HTTP %d in %d ms.", h.Status, h.MS)
	}
	return c
}

func conclude(r Report) (Level, string) {
	worst := OK
	for _, c := range r.Checks {
		if c.Level == Fail || (c.Level == Warn && worst == OK) {
			worst = c.Level
		}
	}
	reached := len(r.Hops) > 0 && r.Hops[0].Status > 0
	if r.Line != nil && r.Line.State != "ok" {
		switch {
		case reached && worst == Fail:
			return Fail, "The site has a problem, and the reference servers do not answer either. A firewall may block them."
		case reached:
			return Warn, "The site answers, but the reference servers do not. A firewall may block them."
		case r.Line.State == "frozen":
			return Fail, "It is your line. Names resolve, but new connections do not get through, which is what a frozen modem looks like."
		default:
			return Fail, "It is your line. Neither name lookups nor connections get through."
		}
	}
	compared := r.Line != nil
	switch {
	case worst == Fail && compared:
		return Fail, "It is the site. Your line opens other connections normally."
	case worst == Fail:
		return Fail, "The site has a problem."
	case worst == Warn:
		return Warn, "The site works, with something to look at."
	case compared:
		return OK, "The site and your line both work."
	}
	return OK, "The site works."
}

func plural(n int, one, many string) string {
	if n == 1 {
		return "1 " + one
	}
	return fmt.Sprintf("%d %s", n, many)
}

func upperFirst(s string) string {
	if s == "" {
		return s
	}
	return strings.ToUpper(s[:1]) + s[1:]
}
