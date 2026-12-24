package diagnose

import (
	"fmt"
	"io"
	"strings"
)

var marks = map[Level]string{OK: "ok  ", Info: "note", Warn: "warn", Fail: "FAIL"}

func WriteText(w io.Writer, r Report) {
	fmt.Fprintf(w, "%s\n%s\n\n", r.Target, r.Headline)
	for _, c := range r.Checks {
		fmt.Fprintf(w, "  %s  %-12s %s\n", marks[c.Level], c.Label, c.Detail)
	}
	if r.Line != nil {
		mark := marks[OK]
		if r.Line.State != "ok" {
			mark = marks[Fail]
		}
		fmt.Fprintf(w, "  %s  %-12s %s\n", mark, "Your line", lineDetail(r.Line))
	}
	if len(r.Hops) > 1 {
		fmt.Fprintln(w, "\n  Path")
		for _, h := range r.Hops {
			fmt.Fprintf(w, "    %-4s %5d ms  %s\n", hopStatus(h), h.MS, h.URL)
		}
	}
	if chain := lastChain(r); len(chain) > 0 {
		fmt.Fprintln(w, "\n  Certificate chain")
		for i, c := range chain {
			fmt.Fprintf(w, "    %s%s  (until %s, issued by %s)\n", strings.Repeat("  ", i), c.Subject, c.NotAfter.Format("2006-01-02"), c.Issuer)
		}
	}
	fmt.Fprintln(w)
}

func WriteMarkdown(w io.Writer, r Report) {
	fmt.Fprintf(w, "### %s\n\n**%s**\n\n| Check | Result | Detail |\n|---|---|---|\n", mdCell(r.Target), mdCell(r.Headline))
	for _, c := range r.Checks {
		fmt.Fprintf(w, "| %s | %s | %s |\n", c.Label, strings.TrimSpace(marks[c.Level]), mdCell(c.Detail))
	}
	if r.Line != nil {
		fmt.Fprintf(w, "| Your line | %s | %s |\n", r.Line.State, lineDetail(r.Line))
	}
	fmt.Fprintf(w, "\nChecked %s from %s by [LinkMedic](https://github.com/eeschimosu/linkmedic).\n\n", r.CheckedAt.Format("2006-01-02 15:04 UTC"), r.Vantage)
}

func lineDetail(l *Line) string {
	names := "names do not resolve"
	if l.DNSOK {
		names = "names resolve"
	}
	return fmt.Sprintf("%d of %d reference servers answer, %s.", l.Passed, l.Total, names)
}

func hopStatus(h Hop) string {
	if h.Status == 0 {
		return "none"
	}
	return fmt.Sprint(h.Status)
}

func lastChain(r Report) []Cert {
	for i := len(r.Hops) - 1; i >= 0; i-- {
		if r.Hops[i].TLS != nil {
			return r.Hops[i].TLS.Chain
		}
	}
	return nil
}

// Redirect targets and certificate names come from the server being checked, so
// they must not be able to inject markup into a CI summary.
func mdCell(s string) string {
	return strings.NewReplacer("|", "\\|", "\n", " ", "\r", " ", "<", "&lt;", "`", "'", "[", "\\[", "]", "\\]").Replace(s)
}
