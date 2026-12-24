# Directories and backlinks

Drafts only. Nothing here has been submitted. Eduard submits each entry by hand.

Rules were read on 24 December 2026; check them again on the day. Facts about the product come from [`LAUNCH_PACK.md`](LAUNCH_PACK.md), including the list of claims to avoid.

## Where we stand

| Place | Ready today? | What is missing | Cost |
|---|---|---|---|
| [GitHub topics](#github-topics) | Yes | Your go | Free |
| [Hacker News](#hacker-news) | After 5 January | Text in your own words | Free |
| [Console.dev](#consoledev) | Yes | Your go; better after the first tag | Free |
| [DevHunt](#devhunt) | Yes | Your go, and a free week | Free, or $49 to choose the week and get a followed link |
| [AlternativeTo](#alternativeto) | Yes | An account | Free |
| [GitHub Marketplace](#github-marketplace) | No | Tagged release and developer agreement | Free |
| [awesome-selfhosted](#awesome-selfhosted) | **No** | First release must be over 4 months old | Free |
| [Awesome-Sysadmin](#awesome-sysadmin) | **No** | First release over 12 months old, and other contributors | Free |
| [Product Hunt](LAUNCH_PACK.md#product-hunt) | After Hacker News | Gallery images | Free |
| [SaaSHub](#saashub) | Yes | An account | Free |
| [MacUpdate](#macupdate) | No | A Mac download people can open | Free |

Suggested order: GitHub topics and the first tag, then Hacker News, Console.dev, DevHunt, AlternativeTo, SaaSHub, Product Hunt. Put 1 May 2027 or later in the calendar for awesome-selfhosted if the tag happens before the end of December.

Most directory links carry `nofollow`. They bring readers more than ranking. The links that count are the ones people add themselves: a README badge, an Action in a workflow, a post about the failure.

---

## GitHub topics

Topics are the cheapest way to be found. The repository has 8; the limit is 20, in lowercase with hyphens, up to 50 characters each.

```bash
gh repo edit eeschimosu/linkmedic \
  --add-topic ssl-certificates,github-actions,monitoring,uptime-monitoring,unifi,shelly,starlink,network-diagnostics,mcp-server
```

New description:

```text
Is it the site, or your line? A Go watchdog that notices a frozen modem, restarts it safely through a smart plug and keeps the evidence, plus a site check for the terminal, the web and GitHub Actions.
```

## Hacker News

Submit at `news.ycombinator.com/submit`, with a title starting `Show HN:`, 80 characters at most.

There is no paste-ready text here on purpose. The [guidelines](https://news.ycombinator.com/newsguidelines.html) forbid generated and AI-edited text, and the older draft in this file broke that rule. It also called the homepage chart "a real silent-freeze trace"; it is a simulation.

Facts, questions to answer and likely replies: [`LAUNCH_PACK.md`, Show HN](LAUNCH_PACK.md#show-hn).

## Console.dev

Send to `hello@console.dev`. They [pick tools](https://console.dev/selection-criteria) whose main user is a developer. The site check and the Action fit that better than the modem watchdog, so lead with them. A version below 1.0 can go in their beta list.

**Subject**

```text
Beta tool: linkmedicd check, a one-command site and certificate check with a GitHub Action
```

**Body**

```text
Hi,

I made linkmedicd, an open source (MIT) command that answers "is it the site, or my line?".

It follows redirects, reads the certificate chain, spots a missing intermediate, and compares the result with your own connection. It prints text, JSON or Markdown and sets an exit code. The same binary runs as a GitHub Action that fails before a certificate expires. No dependencies outside Go's standard library, no account.

Try it: go run github.com/eeschimosu/linkmedic/daemon/cmd/linkmedicd@main check example.com
In the browser: https://linkmedic.iglustar.io/check/
Code: https://github.com/eeschimosu/linkmedic

It began as a watchdog for modems that freeze but still answer ping, and it still does that.

Eduard
```

## DevHunt

Sign in with GitHub at `devhunt.org`. Command line and monitoring tools are accepted, launches last a week, and the [FAQ](https://devhunt.org/faq) describes a free listing and a $49 one. **Take the free one**; the paid link is not worth it before the first release.

| Field | Text |
|---|---|
| Name | `LinkMedic` |
| Tagline | `Is it the site, or your line? One command, one answer.` |
| Website | `https://linkmedic.iglustar.io/check/` |
| Repository | `https://github.com/eeschimosu/linkmedic` |
| Categories | Command line, monitoring, open source |

**Description**

```text
When a page will not open, LinkMedic checks both ends. It looks at the site (name lookup, redirects, certificate chain, answer) and at your own line, then says which one is broken.

Run it in a terminal, in the browser or as a GitHub Action that fails before your certificate expires. JSON, Markdown and a README badge are included. MIT, one Go binary, no dependencies outside the standard library.
```

## AlternativeTo

Sign in and choose "Suggest new application". Icon 280×280 or larger, no links in the description, and expect a long queue. Closed betas are refused, so describe the open source tool and leave the app out until TestFlight is public.

| Field | Text |
|---|---|
| Name | `LinkMedic` |
| Website | `https://linkmedic.iglustar.io` |
| Licence | Open source (MIT), free |
| Platforms | Linux, Mac, Docker, self-hosted, online |
| Alternative to | Uptime Kuma, SmokePing, PingPlotter, "Down for everyone or just me" |
| Tags | network-monitoring, ssl-certificate-check, uptime-monitoring, self-hosted, command-line |

**Description**

```text
LinkMedic tells you whether a site is down or your own connection is.

The command line tool and the web page look up the name, follow every redirect, read the certificate chain and report the answer. The command line tool also tests your own line against three independent providers.

Run as a service, it watches for modems that freeze while their lights stay on and ping still answers. It can restart the modem through a local smart plug, with fixed limits so that it never restarts in a loop, and it keeps a dated log for your internet provider.

It has no account and no telemetry.
```

## GitHub Marketplace

The Action already works with `uses: eeschimosu/linkmedic@main`. [Listing it](https://docs.github.com/en/actions/how-tos/create-and-publish-actions/publish-in-github-marketplace) needs a tagged release, two-factor sign-in, the developer agreement and a unique name. The name in `action.yml` is "LinkMedic site check". Categories: Monitoring, Continuous integration.

## Awesome-Sysadmin

**Not eligible. Do not submit yet.** The [data repository](https://github.com/awesome-foss/awesome-sysadmin-data) asks for a first release more than 12 months ago and use in professional settings. It does not take your own project unless several other people contribute to it, and it bans contributors for generated submissions that break the guidelines.

Ready when all of these are true:

- [ ] First tag is more than 12 months old (January 2028 at the earliest, if tagged in January 2027)
- [ ] A few people other than you have contributed code
- [ ] Someone uses it at work and can say so
- [ ] The project is not already listed in awesome-selfhosted

Facts for the entry (`software/linkmedic.yml`; write the description yourself, under 250 characters): name LinkMedic, website and source as above, licence MIT, platform Go and Docker, section Monitoring.

## awesome-selfhosted

**Not eligible until four months after the first tagged release.** The [data repository](https://github.com/awesome-selfhosted/awesome-selfhosted-data) also states that machine-generated contributions lead to a ban, so the older ready-made YAML was removed from this file. Write the entry by hand, using the facts above, and only submit to one of the two awesome lists.

## SaaSHub

The submission form was not checked today.

| Field | Text |
|---|---|
| Name | `LinkMedic` |
| Website | `https://linkmedic.iglustar.io` |
| Category | Network monitoring, website monitoring |
| Pricing | Free, open source |
| One line | `Tells you whether it is the site or your line, and restarts a frozen modem safely.` |

## MacUpdate

Blocked until there is a public Mac download. When there is one:

| Field | Text |
|---|---|
| Name | `LinkMedic` |
| Requires | macOS 15 or later |
| Price | As decided at release |
| Summary | `Shows in the menu bar whether your internet line really works, and restarts a frozen modem in two steps.` |

**Description**

```text
LinkMedic sits in the menu bar and shows whether new connections really open, not only whether the router says it is online.

When the modem has frozen, you can restart it through a smart plug on your own network. That takes two clicks, never one. Every outage goes into a log you can export as a PDF for your internet provider.

A built-in simulator lets you try all of it without any hardware. It works together with linkmedicd, a free open source service that runs on your network. No account, no telemetry.
```

## Reddit

Drafts for r/selfhosted, r/devops and r/networking are in [`LAUNCH_PACK.md`](LAUNCH_PACK.md#reddit). A question for r/homelab is on day 28 of [`SOCIAL_30D.json`](SOCIAL_30D.json).

---

## Links on our own pages

| Where | Link |
|---|---|
| GitHub "About" | `https://linkmedic.iglustar.io` (already set) |
| README badge examples | `/check/?url=…` |
| README and site footer | `/#links`, the link inspector |
| GitHub Action summary | Add a link to the full report once the Action is tagged |
| `linkmedic.ichim.me` | Keeps working as an alias; every page names `linkmedic.iglustar.io` as canonical |
