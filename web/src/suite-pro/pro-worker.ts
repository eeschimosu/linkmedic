/*
  The server half of Pro: Stripe Checkout in, signed licence key out. No order is stored here: Stripe
  keeps it, and the key is signed again from it whenever the buyer comes back. Until sales open, the
  waitlist keeps the emails people leave, in the site's own D1 database (table pro_waitlist).

  Sales open only when all three are set: PRO_SALES ("open", or "test" with a test key),
  STRIPE_SECRET_KEY of the same kind, and PRO_SIGNING_KEY (Ed25519, PKCS #8, base64).
*/
import { PRO_PLANS, SUITE_PASS, SUPPORT_EMAIL, type SuiteApp } from "./pro.ts";

interface WaitlistStatement {
  bind(...values: unknown[]): WaitlistStatement;
  run(): Promise<unknown>;
}

/** The part of a D1 database that the waitlist uses. */
export interface WaitlistDb {
  prepare(sql: string): WaitlistStatement;
}

export interface ProEnv {
  PRO_SALES?: string;
  STRIPE_SECRET_KEY?: string;
  PRO_SIGNING_KEY?: string;
}

export interface ProLicence {
  v: 1;
  app: SuiteApp | "suite";
  /** First 16 hex digits of the hashed Stripe session, enough for support to find the order. */
  order: string;
  issued: number;
  expires?: number;
  test?: true;
}

const KEY_KIND = { open: /^[sr]k_live_/, test: /^[sr]k_test_/ };
const RENEWAL_GRACE_S = 7 * 86_400;
const STRIPE_VERSION = "2026-12-16.endive";

export function saleState(env: ProEnv): "open" | "test" | "closed" {
  const sale = env.PRO_SALES?.trim();
  if ((sale !== "open" && sale !== "test") || !env.PRO_SIGNING_KEY?.trim()) return "closed";
  return KEY_KIND[sale].test(env.STRIPE_SECRET_KEY?.trim() ?? "") ? sale : "closed";
}

const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

/** `payload.signature`, both base64url. The apps check it offline with the public half of the key. */
export async function signLicence(licence: ProLicence, signingKey: string): Promise<string> {
  const pkcs8 = Uint8Array.from(atob(signingKey.trim()), (char) => char.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, false, ["sign"]);
  const payload = base64url(new TextEncoder().encode(JSON.stringify(licence)));
  const signature = await crypto.subtle.sign(
    { name: "Ed25519" },
    key,
    new TextEncoder().encode(payload),
  );
  return `${payload}.${base64url(new Uint8Array(signature))}`;
}

interface PaymentIntent {
  latest_charge?: { refunded: boolean; disputed: boolean } | null;
}

interface StripeSession {
  id: string;
  created: number;
  livemode: boolean;
  payment_status: string;
  metadata?: { iglustar_pro?: string; iglustar_secret?: string } | null;
  payment_intent?: PaymentIntent | null;
  subscription?: {
    status: string;
    items: { data: { current_period_end?: number }[] };
    latest_invoice?: { id: string; status: string } | null;
  } | null;
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
  Null when the order earns no licence: unpaid, refunded, disputed, ended, or for something else entirely.
  `payment` is the one behind the current period: the order itself, or the newest yearly invoice.
*/
export async function licenceFor(
  session: StripeSession,
  payment?: PaymentIntent | null,
): Promise<ProLicence | null> {
  const app = session.metadata?.iglustar_pro ?? "";
  if (
    session.payment_status !== "paid" ||
    (app !== "suite" && !Object.keys(PRO_PLANS).includes(app))
  )
    return null;
  const charge = payment?.latest_charge;
  if (!charge || charge.refunded || charge.disputed) return null;
  const licence: ProLicence = {
    v: 1,
    app: app as ProLicence["app"],
    order: (await sha256(session.id)).slice(0, 16),
    issued: session.created,
  };
  if (!session.livemode) licence.test = true;
  if (app !== "suite") return licence;
  // Stripe moves the period on before the renewal is paid, so the invoice decides and not the status alone
  const { subscription } = session;
  if (subscription?.status !== "active" || subscription.latest_invoice?.status !== "paid")
    return null;
  const paidUntil = subscription.items.data[0]?.current_period_end;
  return paidUntil ? { ...licence, expires: paidUntil + RENEWAL_GRACE_S } : null;
}

async function joinWaitlist(
  request: Request,
  db: WaitlistDb | undefined,
  app: SuiteApp,
): Promise<Response> {
  // A browser without JavaScript posts the form itself and needs a page back, not JSON
  const plainForm = request.headers
    .get("Content-Type")
    ?.startsWith("application/x-www-form-urlencoded");
  const given = plainForm
    ? new URLSearchParams(await request.text()).get("email")
    : (await readBody(request)).email;
  const email = typeof given === "string" ? given.trim().toLowerCase() : "";
  if (email.length > 254 || !/^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(email)) {
    return json(
      { error: "bad_email", message: "That email address does not look right. Please check it." },
      400,
    );
  }
  try {
    if (!db) throw new Error("no database is bound as DB");
    // Made here, so a site needs no migration step before its first deploy
    await db
      .prepare(
        "CREATE TABLE IF NOT EXISTS pro_waitlist (email TEXT NOT NULL, app TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (email, app))",
      )
      .run();
    await db
      .prepare("INSERT OR IGNORE INTO pro_waitlist (email, app, created_at) VALUES (?, ?, ?)")
      .bind(email, app, Math.floor(Date.now() / 1000))
      .run();
  } catch (error) {
    console.error("pro waitlist:", error instanceof Error ? error.message : "unknown error");
    return json(
      {
        error: "not_saved",
        message: `We could not save your email just now. Please try again, or write to ${SUPPORT_EMAIL}.`,
      },
      503,
    );
  }
  return plainForm
    ? new Response(null, { status: 303, headers: { Location: "/#pro-noted" } })
    : json({ ok: true });
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await request.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Answers /api/pro, /api/pro/waitlist, /api/pro/checkout and /api/pro/license. Null for any other path. */
export async function handlePro(
  request: Request,
  env: ProEnv & { DB?: WaitlistDb },
  app: SuiteApp,
  siteUrl: string,
  fetchImpl: (url: string, init: RequestInit) => Promise<Response> = (url, init) =>
    fetch(url, init),
): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (!["/api/pro", "/api/pro/waitlist", "/api/pro/checkout", "/api/pro/license"].includes(path))
    return null;
  const sale = saleState(env);
  if (path === "/api/pro") {
    if (request.method !== "GET" && request.method !== "HEAD")
      return json({ error: "method_not_allowed" }, 405);
    return json({
      sale,
      currency: "EUR",
      app: PRO_PLANS[app].priceEur,
      suite: SUITE_PASS.priceEur,
    });
  }
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (path === "/api/pro/waitlist") return joinWaitlist(request, env.DB, app);
  if (sale === "closed") {
    return json(
      { error: "not_on_sale", message: "Pro is not on sale yet. Nothing was charged." },
      503,
    );
  }

  const body = await readBody(request);
  const stripe = (resource: string, init: RequestInit = {}) =>
    fetchImpl(`https://api.stripe.com/v1/${resource}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${env.STRIPE_SECRET_KEY?.trim()}`,
        "Stripe-Version": STRIPE_VERSION,
      },
    });
  // The browser that buys keeps a secret and Stripe keeps its hash, so the order id in the address is not enough
  const secret =
    typeof body.secret === "string" && /^[0-9a-f]{64}$/.test(body.secret)
      ? await sha256(body.secret)
      : "";

  if (path === "/api/pro/license") {
    const refused = json(
      {
        error: "no_licence",
        message: "This order has no licence key right now. Try again in an hour, or write to us.",
      },
      404,
    );
    const id = typeof body.session === "string" ? body.session : "";
    if (!secret || !/^cs_(live|test)_[A-Za-z0-9]{20,200}$/.test(id)) return refused;
    const unanswered = json(
      { error: "stripe", message: "Stripe did not answer. Your order is safe. Please try again." },
      502,
    );
    const res = await stripe(
      `checkout/sessions/${id}?expand[]=subscription.latest_invoice&expand[]=payment_intent.latest_charge`,
    );
    if (res.status === 404) return refused;
    if (!res.ok) return unanswered;
    const session = (await res.json()) as StripeSession;
    if (session.metadata?.iglustar_secret !== secret || session.livemode !== (sale === "open"))
      return refused;
    let payment = session.payment_intent;
    const invoice = session.subscription?.latest_invoice?.id;
    if (invoice) {
      const paid = await stripe(
        `invoice_payments?invoice=${encodeURIComponent(invoice)}&status=paid&expand[]=data.payment.payment_intent.latest_charge`,
      );
      if (!paid.ok) return unanswered;
      const { data } = (await paid.json()) as {
        data: { payment: { payment_intent?: PaymentIntent } }[];
      };
      payment = data[0]?.payment.payment_intent;
    }
    const licence = await licenceFor(session, payment);
    if (!licence) return refused;
    return json({
      key: await signLicence(licence, env.PRO_SIGNING_KEY ?? ""),
      app: licence.app,
      renews: licence.expires
        ? new Date((licence.expires - RENEWAL_GRACE_S) * 1000).toISOString()
        : null,
    });
  }

  const suite = body.item === "suite";
  if (!suite && body.item !== "app")
    return json({ error: "bad_request", message: "Choose Pro or All-Access." }, 400);
  if (!secret)
    return json({ error: "bad_request", message: "Please reload the page and try again." }, 400);
  const form = new URLSearchParams({
    mode: suite ? "subscription" : "payment",
    success_url: `${siteUrl}/?pro_session={CHECKOUT_SESSION_ID}#pro`,
    cancel_url: `${siteUrl}/#pro`,
    "metadata[iglustar_pro]": suite ? "suite" : app,
    "metadata[iglustar_secret]": secret,
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": "eur",
    "line_items[0][price_data][unit_amount]": String(
      (suite ? SUITE_PASS : PRO_PLANS[app]).priceEur * 100,
    ),
    "line_items[0][price_data][product_data][name]": suite
      ? SUITE_PASS.name
      : `${PRO_PLANS[app].name} Pro`,
  });
  if (suite) form.set("line_items[0][price_data][recurring][interval]", "year");
  const res = await stripe("checkout/sessions", { method: "POST", body: form });
  const { url } = res.ok ? ((await res.json()) as { url?: string }) : {};
  return url
    ? json({ url })
    : json(
        {
          error: "stripe",
          message: "Stripe did not answer. Nothing was charged. Please try again.",
        },
        502,
      );
}
