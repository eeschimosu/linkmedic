import { GITHUB_REPO_URL, REPO_IS_PUBLIC, TESTFLIGHT_URL } from "./config/site";

export const COPY = {
  brand: "LinkMedic",
  meta: {
    title: "LinkMedic: catches the modem freeze your router misses",
    description:
      "LinkMedic tests real connections every minute, restarts a frozen modem through a smart plug while your backup line carries traffic, and keeps the evidence for your provider.",
  },
  nav: [
    { label: "How it works", href: "#how" },
    { label: "App", href: "#app" },
    { label: "Safeguards", href: "#safeguards" },
    { label: "Evidence", href: "#evidence" },
    { label: "Check a site", href: "/check/" },
    { label: "Pro", href: "#pro" },
  ],
  hero: {
    line1: "Your router says online.",
    line2: "Your modem ",
    line2Serif: "froze.",
    lede: "LinkMedic tests real connections every minute. When the modem locks up with every light still green, it restarts it through a smart plug and moves you to your backup line.",
    imageAlt:
      "A modem frozen in a block of ice with its green lights still on, cabled to a router that also shows green. A satellite dish waits as the backup line.",
    cta: "Set it up",
  },
  check: {
    metaTitle: "Is it the site, or your line? Site check by LinkMedic",
    title: "Is it the site, or your line?",
    lede: "Enter an address that will not open. LinkMedic tries it from Cloudflare's network: name lookup, every redirect, the certificate and the answer. If it works there, look at your own side.",
    teaser: "Something not opening right now?",
    button: "Check it",
  },
  how: {
    title: "Where the connection stops",
    lede: "Routers check that the cable is live and that name lookups answer. A frozen modem passes both, so the backup line never gets its turn.",
    steps: [
      {
        time: "0:00",
        title: "Three real connections, every minute",
        body: "LinkMedic opens a new secure connection to three separate servers. All three get through on the main line, and Starlink stands by.",
      },
      {
        time: "0:42",
        title: "The modem freezes and looks fine",
        body: "The cable link stays up and lookups still answer in 15 ms. New connections go in and never come out. The router reports the line as healthy.",
      },
      {
        time: "3:00",
        title: "Three failed checks, then the plug",
        body: "LinkMedic cuts the modem's power for 30 seconds. Now the router can see the line is down, and it switches to Starlink about two seconds later.",
      },
      {
        time: "6:32",
        title: "The main line returns, the plug locks",
        body: "The modem boots in about three minutes and traffic moves back. The plug then stays locked for two hours, so a longer fault cannot restart it in a loop.",
      },
    ],
  },
  app: {
    title: "The answer is in your menu bar",
    lede: "Glance up during a call to see the live delay, a freeze, or which line you are on. Restarting by hand always takes a second click.",
    phoneCaption:
      "The iPhone app during a freeze: link up, all three connections timing out, Starlink ready.",
  },
  safeguards: {
    title: "It cannot restart your modem in a loop",
    lede: "During a neighbourhood outage, a simple ping script would keep cutting the power. LinkMedic checks these limits in its config and tests them against 10,000 randomised steps.",
    testSourceUrl: `${GITHUB_REPO_URL}/blob/main/daemon/internal/statemachine/fsm_test.go`,
    columns: ["Safeguard", "Default", "Limit", "What it prevents"],
    rows: [
      {
        name: "Failed checks in a row",
        value: "3",
        limit: "2 or more",
        why: "Reacting to one lost packet or one slow server.",
      },
      {
        name: "Wait while on backup",
        value: "15 min",
        limit: "10 min or more",
        why: "Cutting power while UniFi is still settling a normal switch.",
      },
      {
        name: "Pause between restarts",
        value: "2 h",
        limit: "30 min or more",
        why: "Restart loops. The timer is saved, so restarting LinkMedic does not reset it.",
      },
      {
        name: "Restarts in 24 hours",
        value: "4",
        limit: "6 at most",
        why: "Hammering the modem when the fault is further up the line.",
      },
      {
        name: "Plug cannot be reached",
        value: "Always on",
        limit: "Cannot be turned off",
        why: "Counting a restart that never happened.",
      },
      {
        name: "Router protection",
        value: "Always on",
        limit: "Refuses to start",
        why: "Pointing the plug at your router's own address by mistake.",
      },
    ],
  },
  evidence: {
    title: "Show your provider what the router missed",
    lede: "Every freeze is logged with what the router claimed next to what LinkMedic measured. The iPhone and Mac apps turn the log into an A4 PDF on your own device.",
  },
  links: {
    title: "Find the broken link, and the detour",
    lede: "Paste a page, a README or a list of addresses. Every link is followed one redirect at a time, so you see where it breaks, where it takes a detour and which address to use instead.",
    exampleTab: "Example",
    ownTab: "Your links",
    exampleNote: "Example data, not a live check",
    label: "Text with links",
    placeholder: "https://example.com/old-page\n[Docs](https://example.com/docs)",
    privacy:
      "The text stays in your browser. Only the addresses in it are sent, to be checked from Cloudflare's network. Leave out private links.",
    button: "Check links",
    video: {
      label:
        "Demo: five links are pasted and checked. One goes through three redirects, one ends in a 404 and one loops. The result is copied as Markdown.",
      caption: "15 seconds, with sound. The links in it are made up.",
    },
  },
  setup: {
    title: "Start by only watching",
    lede: "Without a smart plug, LinkMedic just records what it sees. Run it for a week, read the log, then decide whether to let it switch the power.",
    beta: REPO_IS_PUBLIC
      ? "The source code is MIT open-source on GitHub; the iPhone TestFlight beta is by invitation for now."
      : "LinkMedic is in private beta. The source code and the TestFlight build are by invitation for now.",
    parts: [
      {
        name: "Watchdog",
        detail: "Runs on Linux, macOS or Docker. One 6.7 MB file, no cloud account.",
        status: "Free",
        href: REPO_IS_PUBLIC ? `${GITHUB_REPO_URL}/tree/main/daemon` : "",
        cta: "Get the source",
        secondaryHref: "",
        secondaryCta: "",
      },
      {
        name: "iPhone app",
        detail: "Live status, outage log and the PDF for your provider. iOS 18 or later.",
        status: "Free in beta",
        href: TESTFLIGHT_URL || (REPO_IS_PUBLIC ? `${GITHUB_REPO_URL}/tree/main/apple` : ""),
        cta: TESTFLIGHT_URL ? "Join TestFlight" : "Build from source",
        secondaryHref:
          !TESTFLIGHT_URL && REPO_IS_PUBLIC
            ? `${GITHUB_REPO_URL}/issues/new?template=beta_access.yml`
            : "",
        secondaryCta: "Ask for an invitation",
      },
      {
        name: "Mac menu bar app",
        detail: "Live delay in the menu bar and a guarded restart. macOS 15 or later.",
        status: "Free in beta",
        href: REPO_IS_PUBLIC ? `${GITHUB_REPO_URL}/tree/main/apple` : "",
        cta: "Get the source",
        secondaryHref: "",
        secondaryCta: "",
      },
    ],
  },
} as const;
