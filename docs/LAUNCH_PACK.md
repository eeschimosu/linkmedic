# LinkMedic launch pack

Drafts only. Nothing here has been posted, submitted, tagged or sent. Eduard approves and posts each item by hand.

Facts were checked against the code and the live site on 24 December 2026. Site rules were read the same day; sources are at the end.

| Also in this pack | What it holds |
|---|---|
| [`SOCIAL_30D.json`](SOCIAL_30D.json) | 30 days of posts and 10 vertical video scripts, all `status: "draft"` |
| [`DIRECTORIES_AND_BACKLINKS.md`](DIRECTORIES_AND_BACKLINKS.md) | Directory entries, who accepts us today and who does not |
| [`APP_STORE_LAUNCH_PACK.md`](APP_STORE_LAUNCH_PACK.md) | Store text, review notes, screenshots |

## Timing

The site and the code can go live today. **Hold Show HN and Product Hunt until Tuesday 5 January 2027 or later.** 11:00 CET on 24 December is 05:00 in New York and 02:00 in San Francisco on Christmas Eve, and each of those launches works properly once.

| When | What |
|---|---|
| Today | Site, `/check/`, command line check and GitHub Action live on `main` |
| Before 5 January | Tag `v0.3.0`, publish the tap if wanted, decide about TestFlight, write the HN text |
| Launch day | Show HN in the morning US Eastern time. Stay at the keyboard for the first hours |
| One to two weeks later | Product Hunt, with what you learned from HN fixed |
| Four months after the first tag | awesome-selfhosted becomes possible |

## Before anything goes out

| # | Do this first | Why |
|---|---|---|
| 1 | Confirm the outage story in your own words: date, how long, which modem | Older drafts said the router stayed green "for 43 minutes". In the code that number is a constant in the simulator (`daemon/internal/sim/simulator.go`), so it can only be used if you remember it that way or have the log. |
| 2 | Tag a release | `@main` works, but people pin versions, and directory clocks start at the first tag. |
| 3 | Write the Hacker News text yourself | HN forbids generated and AI-edited text. This pack gives you facts, not sentences. |
| 4 | Read each subreddit's rules while signed in | Reddit blocks automated reading, so the rules below come from third parties. |
| 5 | Merge `swarm/studio-polish` and deploy the site | The new share card and the link inspector (`/#links`) are on that branch. Day 12 in `SOCIAL_30D.json` and gallery picture 6 need them live. |
| 6 | Decide what to say about the app | It is on TestFlight by invitation. Do not write "download" until there is a public link. |

### Claims to keep straight

| Say | Don't say | Source |
|---|---|---|
| The chart on the homepage is a simulation | "A real silent-freeze trace" (older drafts did) | `web/src/components/FreezeRecorder.tsx` |
| The site check runs from Cloudflare's network | "From around the world": each check uses one place | `web/worker/check.ts` |
| If the site works from outside, look at your own side first | "It is definitely you". A site can block a country or a provider | |
| Sites behind Cloudflare show no expiry date in the web check; the command line version does | "Reads every certificate" | `web/worker/check.ts` |
| Three connections a minute to 1.1.1.1, 8.8.8.8 and 9.9.9.9 | "Never talks to the internet" | `daemon/internal/config/config.go` |
| The link inspector follows up to 10 links you paste | "Crawls your site": it does not open the page and look for links | `web/src/lib/links.ts` |
| The inspector opens on example data and says so | Presenting the example as a live result | `web/src/components/LinkInspector.tsx` |
| No account and no telemetry in the daemon and the app | "Nothing is ever sent": the web check sends the address you type to our Worker | `web/src/pages/privacy.astro` |
| Dry run is the default; switching a plug takes three deliberate settings | "Plug and play" | `README.md` |
| MIT licence | | `LICENSE` |

---

## Positioning

**One line:** Tells you whether it is the site or your line, and restarts the modem when it is your line.

**For:** people who run a modem in bridge mode behind their own router, often with Starlink or 5G as a second line. After that: anyone who has ever asked "is it just me?"

**The problem, in one breath:** some modems freeze with every light on. The cable is up, ping and DNS still answer, and no new connection opens. The router checks ping, sees nothing wrong, and never moves to the backup line.

**What is different**

| | Checks | Fixes |
|---|---|---|
| Uptime Kuma and similar | That a service answers, from wherever you host it | Nothing; it tells you |
| Router failover (ping or DNS) | That packets come back | Moves lines, but only once ping fails |
| Smart plug with a "ping reboot" script | Ping | Restarts, sometimes in a loop during an area outage |
| LinkMedic | Full TCP and TLS connections to three providers | Cuts modem power, then waits: 2 hours between restarts and 4 a day by default |

**Voice:** short, specific, a little dry. Show the command and its output. No adjectives where a number fits.

### Where the open source part ends

Everything in the repository is MIT: daemon, app source, site and Worker. There is nothing to buy today. If someone asks about paid plans, say that no decision is public.

---

## Release checklists

### GitHub release

- [x] MIT licence, README, CONTRIBUTING, SECURITY
- [x] `linkmedicd check`, GitHub Action (`action.yml`), CI that runs the Action against one good and one broken site
- [ ] CI green on `main`
- [ ] **Eduard:** approve the tag
- [ ] Tag twice. The Go module lives in `daemon/`, so `go install …@v0.3.0` needs its own tag

```bash
git tag -a v0.3.0 -m "LinkMedic 0.3.0"
git tag -a daemon/v0.3.0 -m "linkmedicd 0.3.0"
git push origin v0.3.0 daemon/v0.3.0
gh release create v0.3.0 --verify-tag --title "LinkMedic 0.3.0" --notes-file docs/release-notes.md
```

Release notes to paste into `docs/release-notes.md`:

```text
Is it the site, or your line?

- `linkmedicd check example.com` follows redirects, reads the certificate chain and compares the result with your own line. Text, JSON or Markdown. Exit code 1 when something is wrong.
- GitHub Action: `uses: eeschimosu/linkmedic@v0.3.0`. Fails when a site breaks or its certificate gets close to its end.
- https://linkmedic.iglustar.io/check/ runs the same check from outside, with a link and an image to share.
- https://linkmedic.iglustar.io/#links checks up to 10 pasted links and shows every redirect.
- README badge, JSON API and an MCP tool, `check_site`.

First tagged release. The watchdog itself is unchanged: dry run by default.
```

- [ ] After the tag, change `@main` to `@v0.3.0` in `README.md` and `web/src/components/RunItYourself.tsx`
- [ ] Optional: list the Action on GitHub Marketplace. It needs the tagged release, two-factor sign-in and the Marketplace developer agreement

### Homebrew

The formula is a draft in [`packaging/homebrew/linkmedicd.rb`](../packaging/homebrew/linkmedicd.rb). It is not in a tap, and only its syntax has been checked. The official Homebrew repository wants projects with a following, so start with your own tap.

- [ ] **Eduard:** approve publishing a tap
- [ ] After the tag, add these two lines under `homepage`, with the checksum from `curl -sL <url> | shasum -a 256`:
  `url "https://github.com/eeschimosu/linkmedic/archive/refs/tags/v0.3.0.tar.gz"` and `sha256 "…"`
- [ ] Create `eeschimosu/homebrew-tap` and add the file as `Formula/linkmedicd.rb`
- [ ] Test from the tap: `brew install eeschimosu/tap/linkmedicd && brew test linkmedicd && brew audit --strict linkmedicd`
- [ ] Rebuild the site with `PUBLIC_HOMEBREW_TAP=eeschimosu/tap`. A Homebrew tab then appears on `/check/`; until then it stays hidden, because the command would fail

### App Store

State: TestFlight by invitation, App ID `6850350380`. Text, review notes and screenshots are in [`APP_STORE_LAUNCH_PACK.md`](APP_STORE_LAUNCH_PACK.md).

- [x] Privacy manifests, privacy page, offline simulator so a reviewer needs no hardware
- [x] iPhone 6.9", iPad 13" and Mac screenshots in `docs/screenshots/`
- [ ] **Eduard:** open a public TestFlight link, or submit for review
- [ ] Set `PUBLIC_TESTFLIGHT_URL` for the site build once the link is public

### Domain

Details in [`DOMAIN-AND-CF.md`](DOMAIN-AND-CF.md).

- [x] `linkmedic.iglustar.io` is the canonical address; `linkmedic.ichim.me` stays as an alias
- [x] HSTS, CSP, `X-Frame-Options`, `X-Content-Type-Options`
- [ ] Buy nothing for this launch. A separate domain is only worth discussing once people search for the name

### Smoke checks on launch morning

```bash
for p in / /check/ /privacy/ /openapi.json /llms.txt /sitemap.xml; do
  curl -s -o /dev/null -w "%{http_code} $p\n" "https://linkmedic.iglustar.io$p"
done
curl -s "https://linkmedic.iglustar.io/api/v1/check?url=github.com" | jq .headline
curl -s "https://linkmedic.iglustar.io/api/v1/check?url=wrong.host.badssl.com" | jq .headline
go run github.com/eeschimosu/linkmedic/daemon/cmd/linkmedicd@main check github.com
```

The API allows 20 checks a minute per visitor. The demo depends on `badssl.com`, a public test site that is sometimes slow; try it before you link to it.

---

## Show HN

**Write this one yourself.** The [guidelines](https://news.ycombinator.com/newsguidelines.html) say not to post generated or AI-edited text, and [Show HN](https://news.ycombinator.com/showhn.html) wants the maker there to answer. Do not ask anyone to upvote or comment.

- Start the title with `Show HN:`; the limit is 80 characters. Name the failure (a frozen modem that still answers ping), because that is the part people have not seen written down.
- Link to `https://linkmedic.iglustar.io` or to the repository. The repository suits HN slightly better.
- Leave the text box empty and put the story in the first comment.

**Questions to answer in that comment, in your own words**

1. What happened at home, on which day, and how did you notice?
2. What did the router show at that moment, and why did the second line not take over?
3. What did you try first that did not work?
4. What are you unsure about, and what do you want people to tell you?

**Facts you can use**

| Topic | Fact |
|---|---|
| Detection | One TCP and TLS connection to each of three providers per tick; three bad ticks in a row before it calls a freeze |
| Safety | At least 30 minutes between restarts (120 by default), 1 to 6 a day (4 by default), kept on disk so a restart of the daemon does not reset the count |
| Plug | Shelly's own timer turns the power back on, even if the machine running the daemon dies halfway |
| Test | The rules are checked over 10,000 random ticks in `go test -race ./...` |
| Dependencies | The Go daemon has none outside the standard library |
| Certificate reading on Workers | `fetch` in a Worker does not expose the certificate, so the site opens a raw socket, sends its own TLS 1.2 greeting and reads the chain from the answer. Workers cannot open sockets to Cloudflare addresses, so those sites show no dates |
| How it was built | Say plainly which parts you wrote and which parts coding agents wrote. People will ask |

**Likely questions**

| Question | Answer |
|---|---|
| Why not just replace the modem? | You should. This gives you the dated log to ask for it. |
| Why not have the router check a web page? | Good, if yours can. Many offer only ping or DNS. |
| Can it boot-loop my modem? | The limits above are enforced at startup; a config that breaks them is refused. |
| Can someone use the site check to scan my network? | It refuses IP addresses and names that point to a private network, on every redirect as well, only uses ports 80 and 443, and is rate limited. |
| Is it tested on my plug? | Shelly, Homey and a TP-Link/Matter bridge have drivers. Say honestly which ones you have used at home. |

---

## Product Hunt

Limits: name 40, tagline 60, description 500, first comment 5,000 characters. Thumbnail 240×240, gallery 1270×760, up to three topics. Days start at 00:01 Pacific time, and a launch can be scheduled up to 30 days ahead. Asking for upvotes is against the rules; asking for feedback is fine.

**Name:** `LinkMedic`

**Tagline**

```text
Find out if it is the site, or your line
```

**Description**

```text
A page will not open. Is it them, or you? LinkMedic checks the site from outside and your line from inside: name lookup, redirects, certificate and answer. If your modem has frozen with every light on, the open source watchdog notices, restarts it through a smart plug and keeps a dated log for your provider. Free, MIT, no account.
```

**Topics:** Open Source, Developer Tools, Home Automation. Confirm the exact names in the form.

**First comment**

```text
Hi, I'm Eduard. My modem has a habit of freezing with all its lights on. Ping still answers, so the router thinks everything is fine and never switches to the backup line. Meanwhile nothing opens.

LinkMedic started as a small daemon that opens real connections instead of pinging. When three rounds in a row fail, it cuts the modem's power through a smart plug and waits for it to come back. It refuses to do that more than a few times a day, because during an area outage restarting helps nobody.

The part you can try right now needs no hardware. Type an address that will not open and you get the name lookup, every redirect, the certificate chain and the answer, checked from Cloudflare's network. If it works there, run the same check at home with one command and it compares the site with your own line.

There is also a GitHub Action that fails when your certificate is about to expire, and a badge for your README.

The Mac and iPhone app is in a small private beta for now.

I'd like to know which smart plugs and routers you use, and what your last "is it just me?" turned out to be.
```

**Link inspector gallery:** five finished slides at 1270×760 and a 15-second video are in [`launch-gallery/`](launch-gallery/README.md), for a launch that leads with the link inspector. The table below is the plan for the "site or line" launch.

**Gallery** (real captures only)

| # | Capture | Headline |
|---|---|---|
| 1 | `/check/?url=wrong.host.badssl.com`, light theme | Is it the site, or your line? |
| 2 | Terminal: `linkmedicd check` with the "Your line" row visible | The same question, asked from home |
| 3 | Homepage chart at 3:00, labelled "Simulation" | Green lights. No internet. |
| 4 | Failed GitHub Action run with its summary | Hear about the certificate before your users do |
| 5 | `docs/screenshots/macos-01-menubar-freeze.png` | In the menu bar (private beta) |
| 6 | `/#links` with your own links checked, not the example | Where does this link really go? |

---

## Reddit

Post from an account that already takes part in the community. One community per day at most. Always say that you made it. If a rule below turns out different in the sidebar, the sidebar wins.

### r/selfhosted

Reported: projects younger than three months belong in a pinned megathread. Check, and post this there as a comment if so.

**Title**

```text
LinkMedic: a small Go daemon that notices when a modem is frozen but still answers ping (MIT, no cloud)
```

**Body**

```text
I made this, so take it with the usual salt.

My modem sits in bridge mode behind my own router. Sometimes it freezes in a way the router can't see: the cable is up, ping and DNS answer, and no new TCP connection opens. The router's failover checks ping, so the backup line never takes over.

linkmedicd opens a real TLS connection to three providers every minute. After three bad rounds it can switch the modem off and on through a local smart plug (Shelly, Homey, or a TP-Link/Matter bridge).

What I cared about most is that it does not make things worse:

- dry run by default, and it works fine without any plug as a logger
- at least 30 minutes between restarts, 2 hours by default
- at most 4 restarts a day by default, remembered across daemon restarts
- it refuses to start if the plug address is your router's address

It runs as one Go binary or a container, has Prometheus metrics, and needs no account.

There is also a one-off command that needs no setup and answers "is it the site or my line?":

go run github.com/eeschimosu/linkmedic/daemon/cmd/linkmedicd@main check example.com

Code: https://github.com/eeschimosu/linkmedic

Which plugs or routers should it support next?
```

### r/devops

Reported: self-promotion goes in the weekly thread, with your connection to the project stated. Post it as a comment there.

**Title** (only if a separate post is allowed)

```text
A GitHub Action that fails when a certificate is about to expire or a redirect breaks
```

**Body**

```text
Disclosure: I wrote this. MIT, nothing to buy.

A small Action that checks your public addresses on a schedule. It fails the job when a name stops resolving, redirects loop, the server leaves out an intermediate certificate, the page errors, or a certificate has fewer than 21 days left. The report lands in the job summary.

- uses: eeschimosu/linkmedic@main
  with:
    urls: |
      https://example.com/
    warn-days: "21"
    fail-on: warn

It builds a Go binary with no dependencies outside the standard library, so there is no container to pull and little to audit. The same binary runs in a terminal and prints JSON or Markdown.

The missing intermediate is the one I find most useful: browsers often hide it, while curl and other machines fail.

https://github.com/eeschimosu/linkmedic

What do you check that this doesn't?
```

### r/networking

Reported: the community is about enterprise networks, and home networking is usually off topic. The question below is about the failure, not the product. Leave the link out unless someone asks. If the rules exclude it, use r/HomeNetworking or r/homelab instead.

**Title**

```text
Link up, ICMP and DNS fine, no new TCP sessions: how do you detect a CPE that only stops forwarding new flows?
```

**Body**

```text
I keep seeing a cable modem in bridge mode fail like this:

- Ethernet link stays up and the DHCP lease stays valid
- ICMP and UDP DNS to public resolvers keep answering with normal latency
- new TCP sessions get no answer, so nothing over TLS opens
- power cycling the modem fixes it; restarting the router does not

An SLA probe on ICMP or DNS stays green, so failover never triggers. I ended up probing with full TLS handshakes to three unrelated providers and only calling it a failure when several rounds in a row are bad.

My guess is a full or stuck session table in the modem, but I have no visibility into it. [Eduard: keep this line only if it is still your best guess.]

For those running CPE you don't control: what do you probe with, and how do you keep it from flapping during a real upstream outage?
```

---

## Handles and bios

Handles were not checked, because that needs a signed-in browser. Try `linkmedic`, then `linkmedicapp`.

**X** (limit 160)

```text
Is it the site, or your line? Open source modem watchdog and site check. MIT, no account. linkmedic.iglustar.io
```

**GitHub repository description** (limit 350)

```text
Is it the site, or your line? A Go watchdog that notices a frozen modem, restarts it safely through a smart plug and keeps the evidence, plus a site check for the terminal, the web and GitHub Actions.
```

**GitHub topics to add** (8 set today, limit 20): `ssl-certificates`, `github-actions`, `monitoring`, `uptime-monitoring`, `unifi`, `shelly`, `starlink`, `network-diagnostics`, `mcp-server`

---

## Sources

Read on 24 December 2026: [HN guidelines](https://news.ycombinator.com/newsguidelines.html), [Show HN rules](https://news.ycombinator.com/showhn.html), [Product Hunt launch guide](https://help.producthunt.com/en/articles/479557-how-to-post-a-product), [GitHub topics](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/classifying-your-repository-with-topics), [publishing an Action](https://docs.github.com/en/actions/how-tos/create-and-publish-actions/publish-in-github-marketplace). Reddit rules could not be read directly and are marked "Reported".
