package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/url"
	"os"
	"os/signal"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/eeschimosu/linkmedic/daemon/internal/config"
	"github.com/eeschimosu/linkmedic/daemon/internal/diagnose"
	"github.com/eeschimosu/linkmedic/daemon/internal/probe"
)

const checkUsage = `Is it the site, or your line?

Usage: linkmedicd check [flags] <address> [address ...]

Follows redirects, reads the certificate chain, and compares the result with
fresh connections to well-known servers. Never touches a smart plug.

Exit codes: 0 no problem at the --fail-on level, 1 problem found, 2 wrong usage.

Flags:
`

// runCheck implements "linkmedicd check" and returns the process exit code.
func runCheck(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("check", flag.ContinueOnError)
	fs.SetOutput(stderr)
	var (
		asJSON   = fs.Bool("json", false, "Print a JSON array of reports")
		asMD     = fs.Bool("markdown", false, "Print Markdown")
		summary  = fs.String("summary", "", "Also append Markdown to this `file` (for $GITHUB_STEP_SUMMARY)")
		skipLine = fs.Bool("skip-line", false, "Skip the comparison with reference servers (useful in CI)")
		timeout  = fs.Duration("timeout", 10*time.Second, "Time limit for each request")
		warnDays = fs.Int("warn-days", 21, "Warn when a certificate has fewer `days` left")
		failOn   = fs.String("fail-on", "fail", "Exit 1 on this `level`: fail, warn or never")
	)
	fs.Usage = func() {
		fmt.Fprint(stderr, checkUsage)
		fs.PrintDefaults()
	}

	var addresses []string
	if i := slices.Index(args, "--"); i >= 0 {
		args, addresses = args[:i], args[i+1:]
	}
	// The flag package stops at the first address. Keep going so flags work on either side of it.
	for rest := args; ; rest = fs.Args()[1:] {
		if err := fs.Parse(rest); err != nil {
			if errors.Is(err, flag.ErrHelp) {
				return 0
			}
			return 2
		}
		if fs.NArg() == 0 {
			break
		}
		addresses = append(addresses, fs.Arg(0))
	}
	if *failOn != "fail" && *failOn != "warn" && *failOn != "never" {
		fmt.Fprintf(stderr, "--fail-on must be fail, warn or never, not %q\n", *failOn)
		return 2
	}
	if *timeout <= 0 {
		fmt.Fprintln(stderr, "--timeout must be longer than zero")
		return 2
	}
	if len(addresses) == 0 {
		fs.Usage()
		return 2
	}
	targets := make([]*url.URL, len(addresses))
	for i, a := range addresses {
		u, err := diagnose.ParseTarget(a)
		if err != nil {
			fmt.Fprintln(stderr, err)
			return 2
		}
		targets[i] = u
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()

	opt := diagnose.Options{
		Timeout:  *timeout,
		WarnDays: *warnDays,
		Agent:    "LinkMedic-Check/" + version + " (+https://linkmedic.iglustar.io/check/)",
	}
	if !*skipLine {
		p := config.DefaultConfig().Probe
		opt.Line = probe.NewLiveProber(p.Endpoints, p.DNSTargets, time.Duration(p.TimeoutSeconds)*time.Second, p.MinSuccesses)
	}

	reports := make([]diagnose.Report, len(targets))
	var wg sync.WaitGroup
	slots := make(chan struct{}, 8)
	for i, u := range targets {
		wg.Go(func() {
			slots <- struct{}{}
			defer func() { <-slots }()
			reports[i] = diagnose.Run(ctx, u, opt)
		})
	}
	wg.Wait()

	if *asJSON {
		enc := json.NewEncoder(stdout)
		enc.SetIndent("", "  ")
		enc.SetEscapeHTML(false)
		_ = enc.Encode(reports)
	}
	code := 0
	var md strings.Builder
	for _, r := range reports {
		diagnose.WriteMarkdown(&md, r)
		if !*asJSON && !*asMD {
			diagnose.WriteText(stdout, r)
		}
		if (r.Verdict == diagnose.Fail && *failOn != "never") || (r.Verdict == diagnose.Warn && *failOn == "warn") {
			code = 1
		}
	}
	if *asMD && !*asJSON {
		fmt.Fprint(stdout, md.String())
	}
	if *summary != "" {
		if err := appendFile(*summary, md.String()); err != nil {
			fmt.Fprintf(stderr, "could not write summary: %v\n", err)
			return 2
		}
	}
	return code
}

func appendFile(path, text string) error {
	f, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	_, writeErr := f.WriteString(text)
	return errors.Join(writeErr, f.Close())
}
