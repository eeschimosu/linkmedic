/*
  Free and Pro: one price list and one section shared by every Iglustar site.
  Source of truth: eeschimosu/sienna, app/src/suite-pro/. The other sites carry identical copies;
  change it here first, then copy it over.
*/
export type SuiteApp =
  | "sienna"
  | "linkmedic"
  | "lazymdm"
  | "flapboard"
  | "fleethud"
  | "aerofractal"
  | "localbrain";

export interface ProPlan {
  name: string;
  priceEur: number;
  /** The repository carries an MIT licence file. */
  mit: boolean;
  free: string[];
  pro: string[];
}

export const SUITE_PASS = { name: "Iglustar All-Access", priceEur: 49 };
export const SUPPORT_EMAIL = "support@iglustar.io";

/** For every site's terms and privacy pages. */
export const PRO_TERMS =
  "Pro is not on sale yet. When it opens, Moversclan BV sells it, Stripe takes the payment and prices include VAT. You can cancel within 14 days of buying and get your money back. All-Access renews every year until you tell us to stop it.";
export const PRO_PRIVACY =
  "If you buy Pro, Stripe handles the payment and keeps the order. We ask Stripe for the order to make your licence key, and store no copy of it. Your browser keeps the order reference and a secret that proves the order is yours, so the key is there when you come back.";
/** Belongs next to PRO_PRIVACY on every site's privacy page. */
export const WAITLIST_PRIVACY = `If you leave your email to hear when Pro opens, we store the address and the date with Cloudflare, because you asked us to. We use it for that one message and nothing else. Write to ${SUPPORT_EMAIL} and we delete it.`;

export const PRO_PLANS: Record<SuiteApp, ProPlan> = {
  sienna: {
    name: "Sienna",
    priceEur: 19,
    mit: true,
    free: ["All 30 themes and the installer", "Pigment lab, exports and API"],
    pro: ["Your own pigment in all 30 configs, kept in sync", "A signed iPhone and iPad app"],
  },
  linkmedic: {
    name: "LinkMedic",
    priceEur: 29,
    mit: true,
    free: ["The watchdog, with smart plug recovery", "Site check and link check"],
    pro: ["Signed Mac and iPhone apps that update themselves", "A monthly report on your line"],
  },
  lazymdm: {
    name: "lazymdm",
    priceEur: 29,
    mit: false,
    free: ["Every command, for any number of devices", "Your own server, console and MCP"],
    pro: ["A signed iPhone and iPad app", "Ready-made policies for common teams"],
  },
  flapboard: {
    name: "FlapBoard",
    priceEur: 19,
    mit: false,
    free: ["Every mode, finish and sound there is today", "Casting from phone to wall"],
    pro: ["Boards that change on a schedule", "New finishes and sound sets as they come"],
  },
  fleethud: {
    name: "FleetHUD",
    priceEur: 29,
    mit: true,
    free: ["The collector, for any number of machines", "The web console"],
    pro: [
      "Signed Mac and iPhone apps that update themselves",
      "Alerts on your phone, and 90 days of history",
    ],
  },
  aerofractal: {
    name: "aerofractal",
    priceEur: 19,
    mit: true,
    free: ["The whole window manager", "Config studio and importer"],
    pro: ["A signed build that updates itself", "Named spaces that reopen their apps"],
  },
  localbrain: {
    name: "LocalBrain",
    priceEur: 29,
    mit: true,
    free: ["The engine, search and MCP server", "Git sync between your machines"],
    pro: ["A Mac menu bar app", "One-click setup for every agent you use"],
  },
};

const plans = Object.values(PRO_PLANS);
const SEPARATELY_EUR = plans.reduce((sum, plan) => sum + plan.priceEur, 0);

const say = (word: string) => `<span class="suite-pro__say">${word}</span>`;
const YES = `<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 10.5 4 4 8-9"/></svg>${say("Yes")}`;
const NO = `<span aria-hidden="true">&ndash;</span>${say("No")}`;

const row = (text: string, inFree: boolean) =>
  `<tr><th scope="row">${text}</th><td>${inFree ? YES : NO}</td><td>${YES}</td></tr>`;

const offer = (
  item: "app" | "suite",
  title: string,
  eur: number,
  unit: string,
  detail: string,
) => `<li>
      <h3>${title}</h3>
      <p class="suite-pro__price"><strong>&euro;${eur}</strong> ${unit}</p>
      <p>${detail}</p>
      <button type="button" class="suite-pro__button" data-pro-buy="${item}" hidden>Buy for &euro;${eur}</button>
    </li>`;

/** Posts without JavaScript too: the server then sends the browser back to #pro-noted. */
const waitlist = (name: string) => `<div class="suite-pro__wait" data-pro-wait>
      <form method="post" action="/api/pro/waitlist" data-pro-list>
        <label for="pro-email">Hear when it opens</label>
        <p id="pro-email-why">You get one email on the day ${name} Pro opens, and nothing else.</p>
        <div class="suite-pro__row">
          <input id="pro-email" name="email" type="email" autocomplete="email" autocapitalize="off" spellcheck="false" required maxlength="254" placeholder="you@example.com" aria-describedby="pro-email-why">
          <button type="submit" class="suite-pro__button">Tell me</button>
        </div>
      </form>
      <div class="suite-pro__noted" id="pro-noted" tabindex="-1" data-pro-noted>
        <svg viewBox="0 0 20 20" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 10.5 4 4 8-9"/></svg>
        <p><strong>You are on the list.</strong> We write to you once, on the day ${name} Pro opens.</p>
      </div>
    </div>`;

/** The section as HTML, so Astro and React sites show exactly the same one. Nothing in it comes from a visitor. */
export function proSection(app: SuiteApp): string {
  const { name, priceEur, mit, free, pro } = PRO_PLANS[app];
  return `<section class="suite-pro" id="pro" tabindex="-1" aria-labelledby="pro-title">
  <div class="suite-pro__in">
    <h2 id="pro-title">Use it free. Go Pro when you <em class="suite-serif">live in it.</em></h2>
    <p class="suite-pro__lede">Free is not a trial. ${mit ? "The code stays open under the MIT licence, and nothing" : "Nothing"} that is free today moves behind Pro.</p>
    <table>
      <thead><tr><td></td><th scope="col">Free</th><th scope="col">Pro</th></tr></thead>
      <tbody>${free.map((text) => row(text, true)).join("")}${pro.map((text) => row(text, false)).join("")}${row("Help by email from the person who wrote it", false)}</tbody>
    </table>
    <ul class="suite-pro__offers">${offer("app", `${name} Pro`, priceEur, "once", "Yours to keep.")}${offer(
      "suite",
      SUITE_PASS.name,
      SUITE_PASS.priceEur,
      "a year",
      `Pro in all ${plans.length} Iglustar tools. Bought one by one they cost &euro;${SEPARATELY_EUR}.`,
    )}</ul>
    ${waitlist(name)}
    <p class="suite-pro__note" role="status" data-pro-note>Pro is still being built and is not on sale yet, so nothing here can charge you.</p>
    <div class="suite-pro__key" data-pro-key hidden>
      <h3>Your licence key</h3>
      <code data-pro-code></code>
      <p data-pro-until></p>
      <button type="button" class="suite-pro__button" data-pro-copy>Copy the key</button>
    </div>
  </div>
</section>`;
}
