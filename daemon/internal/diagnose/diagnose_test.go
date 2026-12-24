package diagnose

import (
	"context"
	"crypto/x509"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/eeschimosu/linkmedic/daemon/internal/probe"
)

type fakeLine probe.Snapshot

func (f fakeLine) Probe(context.Context) probe.Snapshot { return probe.Snapshot(f) }

var (
	lineOK      = fakeLine{TCPHealthy: true, TCPPassed: 3, TCPTotal: 3, PrimaryDNSOK: true}
	lineFrozen  = fakeLine{TCPTotal: 3, PrimaryDNSOK: true}
	lineOffline = fakeLine{TCPTotal: 3}
)

func run(t *testing.T, target string, opt Options) Report {
	t.Helper()
	u, err := ParseTarget(target)
	if err != nil {
		t.Fatal(err)
	}
	if opt.Timeout == 0 {
		opt.Timeout = 3 * time.Second
	}
	return Run(context.Background(), u, opt)
}

func check(t *testing.T, r Report, id string) Check {
	t.Helper()
	for _, c := range r.Checks {
		if c.ID == id {
			return c
		}
	}
	t.Fatalf("report has no %q check: %+v", id, r.Checks)
	return Check{}
}

func trusting(srv *httptest.Server) *x509.CertPool {
	pool := x509.NewCertPool()
	pool.AddCert(srv.Certificate())
	return pool
}

func TestHealthySiteReadsChainAndHSTS(t *testing.T) {
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Strict-Transport-Security", "max-age=1")
	}))
	defer srv.Close()

	r := run(t, srv.URL, Options{RootCAs: trusting(srv), WarnDays: 21, Line: lineOK})
	if r.Verdict != OK {
		t.Fatalf("verdict %s, checks %+v", r.Verdict, r.Checks)
	}
	if tls := r.Hops[0].TLS; tls == nil || !tls.Trusted || len(tls.Chain) == 0 || tls.Version == "" {
		t.Fatalf("certificate chain not read: %+v", tls)
	}
	if c := check(t, r, "hsts"); c.Level != OK {
		t.Fatalf("hsts: %+v", c)
	}
}

func TestUntrustedCertificateIsTheSitesFaultAndStillShowsChain(t *testing.T) {
	srv := httptest.NewTLSServer(http.NotFoundHandler())
	defer srv.Close()

	r := run(t, srv.URL, Options{Line: lineOK})
	if r.Verdict != Fail || !strings.HasPrefix(r.Headline, "It is the site") {
		t.Fatalf("%s %q", r.Verdict, r.Headline)
	}
	if c := check(t, r, "certificate"); c.Level != Fail {
		t.Fatalf("certificate: %+v", c)
	}
	if len(r.Hops[0].TLS.Chain) == 0 {
		t.Fatal("chain missing on a failed verification")
	}
}

func TestExpiringCertificateWarns(t *testing.T) {
	srv := httptest.NewTLSServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	defer srv.Close()

	r := run(t, srv.URL, Options{RootCAs: trusting(srv), WarnDays: 1_000_000})
	if c := check(t, r, "certificate"); c.Level != Warn || r.Verdict != Warn {
		t.Fatalf("%s %+v", r.Verdict, c)
	}
}

func TestRedirects(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/ok", func(http.ResponseWriter, *http.Request) {})
	mux.Handle("/one", http.RedirectHandler("/ok", http.StatusFound))
	mux.Handle("/two", http.RedirectHandler("/one", http.StatusFound))
	mux.Handle("/three", http.RedirectHandler("/two", http.StatusFound))
	mux.Handle("/loop", http.RedirectHandler("/loop", http.StatusFound))
	mux.Handle("/app", http.RedirectHandler("tel:123", http.StatusFound))
	mux.HandleFunc("/cookie", func(w http.ResponseWriter, r *http.Request) {
		if _, err := r.Cookie("seen"); err != nil {
			http.SetCookie(w, &http.Cookie{Name: "seen", Value: "1"})
			http.Redirect(w, r, "/cookie", http.StatusFound)
		}
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	for path, want := range map[string]struct {
		level Level
		hops  int
	}{
		"/ok":     {OK, 1},
		"/one":    {OK, 2},
		"/three":  {Warn, 4},
		"/loop":   {Fail, maxHops},
		"/cookie": {OK, 2},
	} {
		r := run(t, srv.URL+path, Options{})
		if c := check(t, r, "redirects"); c.Level != want.level || len(r.Hops) != want.hops {
			t.Errorf("%s: got %s with %d hops, want %s with %d", path, c.Level, len(r.Hops), want.level, want.hops)
		}
	}
	if r := run(t, srv.URL+"/app", Options{}); r.Verdict != Fail {
		t.Errorf("redirect to tel: should fail, got %s", r.Verdict)
	}
}

func TestStatusLevels(t *testing.T) {
	for status, want := range map[int]Level{200: OK, 403: Warn, 404: Fail, 410: Fail, 429: Warn, 503: Fail, 999: Warn} {
		if got := answerCheck(Hop{Status: status}).Level; got != want {
			t.Errorf("HTTP %d: got %s, want %s", status, got, want)
		}
	}
	if got := answerCheck(Hop{Status: 200, MS: 2500}).Level; got != Warn {
		t.Errorf("slow answer: got %s", got)
	}
}

func TestVerdictSeparatesSiteFromLine(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	up := srv.URL
	closed := httptest.NewServer(nil)
	down := closed.URL
	closed.Close()
	defer srv.Close()

	for _, tc := range []struct {
		name, target string
		line         probe.Prober
		want         string
	}{
		{"site down, line fine", down, lineOK, "It is the site"},
		{"frozen modem", down, lineFrozen, "It is your line. Names resolve"},
		{"line down", down, lineOffline, "It is your line. Neither"},
		{"firewalled reference servers", up, lineFrozen, "The site answers, but"},
		{"no comparison asked", down, nil, "The site has a problem"},
	} {
		if r := run(t, tc.target, Options{Line: tc.line}); !strings.HasPrefix(r.Headline, tc.want) {
			t.Errorf("%s: %q", tc.name, r.Headline)
		}
	}
}

func TestParseTarget(t *testing.T) {
	for in, want := range map[string]string{
		"example.com":                     "https://example.com/",
		" http://example.com/a?b=1#frag ": "http://example.com/a?b=1",
		"https://user:secret@example.com": "https://example.com/",
	} {
		u, err := ParseTarget(in)
		if err != nil || u.String() != want {
			t.Errorf("%q: got %v, %v, want %s", in, u, err, want)
		}
	}
	for _, bad := range []string{"", "ftp://example.com", "https://", "file:///etc/passwd"} {
		if u, err := ParseTarget(bad); err == nil {
			t.Errorf("%q accepted as %s", bad, u)
		}
	}
}

func TestMarkdownCannotBeInjectedByTheCheckedServer(t *testing.T) {
	var b strings.Builder
	u, _ := url.Parse("https://example.com/")
	WriteMarkdown(&b, Report{Target: u.String(), Checks: []Check{{Label: "x", Level: OK, Detail: "a|b\n<img src=x> [c](d)"}}})
	if got := b.String(); strings.Contains(got, "<img") || strings.Contains(got, "a|b") || strings.Contains(got, " [c](d)") {
		t.Fatalf("unescaped output:\n%s", got)
	}
}
