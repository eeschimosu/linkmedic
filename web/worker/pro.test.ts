import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PRO_PLANS, SUITE_PASS, proSection, type SuiteApp } from "../src/suite-pro/pro.ts";
import { handlePro, saleState } from "../src/suite-pro/pro-worker.ts";

const SITE = "https://flapboard.iglustar.io";
const SESSION = `cs_live_${"a1B2".repeat(8)}`;
const SECRET = "5e".repeat(32);
const SECRET_HASH = Array.from(
  new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(SECRET))),
  (byte) => byte.toString(16).padStart(2, "0"),
).join("");
const fromBase64url = (text: string) =>
  Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (char) =>
    char.charCodeAt(0),
  );

async function openShop() {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const pkcs8 = new Uint8Array(
    (await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer,
  );
  return {
    publicKey: pair.publicKey,
    env: {
      PRO_SALES: "open",
      STRIPE_SECRET_KEY: ["sk", "live", "x"].join("_"),
      PRO_SIGNING_KEY: btoa(String.fromCharCode(...pkcs8)),
    },
  };
}

const post = (path: string, body: unknown) =>
  new Request(`${SITE}${path}`, { method: "POST", body: JSON.stringify(body) });

const paid = (over: Record<string, unknown> = {}) => ({
  id: SESSION,
  created: 1_800_000_000,
  livemode: true,
  payment_status: "paid",
  metadata: { iglustar_pro: "flapboard", iglustar_secret: SECRET_HASH },
  payment_intent: { latest_charge: { refunded: false, disputed: false } },
  subscription: null,
  ...over,
});

describe("Pro", () => {
  it("sells nothing until the switch, a matching Stripe key and the signing key are all set", async () => {
    const { env } = await openShop();
    assert.equal(saleState(env), "open");
    for (const missing of [
      { PRO_SALES: undefined },
      { PRO_SALES: "yes" },
      { PRO_SALES: "test" },
      { STRIPE_SECRET_KEY: undefined },
      { STRIPE_SECRET_KEY: ["sk", "test", "x"].join("_") },
      { PRO_SIGNING_KEY: undefined },
    ]) {
      assert.equal(saleState({ ...env, ...missing }), "closed");
    }
    const never = () => assert.fail("Stripe must not be called while sales are closed");
    const status = await handlePro(new Request(`${SITE}/api/pro`), {}, "flapboard", SITE, never);
    assert.deepEqual(await status!.json(), { sale: "closed", currency: "EUR", app: 19, suite: 49 });
    for (const [path, body] of [
      ["/api/pro/checkout", { item: "app" }],
      ["/api/pro/license", { session: SESSION }],
    ] as const) {
      const res = await handlePro(post(path, body), {}, "flapboard", SITE, never);
      assert.equal(res!.status, 503);
      assert.match(((await res!.json()) as { message: string }).message, /Nothing was charged/);
    }
    assert.equal(await handlePro(new Request(`${SITE}/api/health`), {}, "flapboard", SITE), null);
  });

  it("asks Stripe for the listed price, once for the app and yearly for all of them", async () => {
    const { env } = await openShop();
    const sent: URLSearchParams[] = [];
    const stripe = async (_url: string, init: RequestInit) => {
      sent.push(new URLSearchParams(String(init.body)));
      return Response.json({ url: "https://checkout.stripe.com/c/pay/x" });
    };
    for (const item of ["app", "suite"]) {
      const res = await handlePro(
        post("/api/pro/checkout", { item, price: 1, secret: SECRET }),
        env,
        "flapboard",
        SITE,
        stripe,
      );
      assert.deepEqual(await res!.json(), { url: "https://checkout.stripe.com/c/pay/x" });
    }
    const pick = (form: URLSearchParams) =>
      [
        "mode",
        "metadata[iglustar_pro]",
        "line_items[0][price_data][unit_amount]",
        "line_items[0][price_data][recurring][interval]",
      ].map((name) => form.get(name));
    assert.deepEqual(pick(sent[0]!), ["payment", "flapboard", "1900", null]);
    assert.deepEqual(pick(sent[1]!), ["subscription", "suite", "4900", "year"]);
    assert.ok(sent.every((form) => form.get("metadata[iglustar_secret]") === SECRET_HASH));
    for (const body of [
      { item: "gold", secret: SECRET },
      { item: "app" },
      { item: "app", secret: "short" },
    ]) {
      const wrong = await handlePro(
        post("/api/pro/checkout", body),
        env,
        "flapboard",
        SITE,
        stripe,
      );
      assert.equal(wrong!.status, 400);
    }
    assert.equal(sent.length, 2);
  });

  it("signs a key that the public half accepts, and refuses orders that did not pay for one", async () => {
    const { env, publicKey } = await openShop();
    const good = { refunded: false, disputed: false };
    const ask = async (
      session: Record<string, unknown>,
      id = SESSION,
      secret: unknown = SECRET,
      yearly: unknown = good,
    ) => {
      const stripe = async (url: string) =>
        Response.json(
          url.includes("/invoice_payments?invoice=in_1&")
            ? { data: yearly ? [{ payment: { payment_intent: { latest_charge: yearly } } }] : [] }
            : session,
        );
      return (await handlePro(
        post("/api/pro/license", { session: id, secret }),
        env,
        "flapboard",
        SITE,
        stripe,
      ))!;
    };

    const once = (await (await ask(paid())).json()) as { key: string; renews: string | null };
    const [payload, signature] = once.key.split(".") as [string, string];
    const signed = new TextEncoder().encode(payload);
    assert.ok(
      await crypto.subtle.verify({ name: "Ed25519" }, publicKey, fromBase64url(signature), signed),
    );
    const licence = JSON.parse(new TextDecoder().decode(fromBase64url(payload))) as Record<
      string,
      unknown
    >;
    assert.equal(licence.app, "flapboard");
    assert.equal(licence.expires, undefined);
    assert.equal(once.renews, null);
    assert.ok(!JSON.stringify(licence).includes(SESSION));

    const year = (status: string, invoice = "paid") =>
      paid({
        metadata: { iglustar_pro: "suite", iglustar_secret: SECRET_HASH },
        payment_intent: null,
        subscription: {
          status,
          items: { data: [{ current_period_end: 1_831_536_000 }] },
          latest_invoice: { id: "in_1", status: invoice },
        },
      });
    const suite = (await (await ask(year("active"))).json()) as { app: string; renews: string };
    assert.equal(suite.app, "suite");
    assert.equal(suite.renews, new Date(1_831_536_000_000).toISOString());

    for (const refused of [
      paid({ payment_status: "unpaid" }),
      paid({ payment_intent: { latest_charge: { refunded: true, disputed: false } } }),
      paid({ payment_intent: { latest_charge: { refunded: false, disputed: true } } }),
      paid({ payment_intent: null }),
      paid({ metadata: {} }),
      paid({ metadata: { iglustar_pro: "toString", iglustar_secret: SECRET_HASH } }),
      paid({ metadata: { iglustar_pro: "flapboard" } }),
      paid({ livemode: false }),
      year("past_due"),
      year("canceled"),
      year("active", "draft"),
      year("active", "open"),
    ]) {
      assert.equal((await ask(refused)).status, 404);
    }
    // The order id alone, from a log or a shared link, is worth nothing without the buyer's secret
    for (const secret of [undefined, "", "0f".repeat(32)]) {
      assert.equal((await ask(paid(), SESSION, secret ?? null)).status, 404);
    }
    for (const charge of [null, { ...good, refunded: true }, { ...good, disputed: true }]) {
      assert.equal((await ask(year("active"), SESSION, SECRET, charge)).status, 404);
    }
    assert.equal((await ask(paid(), "../customers")).status, 404);
  });

  it("keeps an email for the day sales open, once per address", async () => {
    const sent: { sql: string; values: unknown[] }[] = [];
    const statement = (sql: string, values: unknown[] = []) => ({
      bind: (...bound: unknown[]) => statement(sql, bound),
      run: async () => void sent.push({ sql, values }),
    });
    const DB = { prepare: (sql: string) => statement(sql) };
    const join = async (email: unknown, env = { DB } as { DB?: typeof DB }) =>
      (await handlePro(post("/api/pro/waitlist", { email }), env, "flapboard", SITE))!;

    assert.equal((await join(" Ana@Example.com ")).status, 200);
    const [created, saved] = sent;
    assert.ok(created && saved);
    assert.match(created.sql, /^CREATE TABLE IF NOT EXISTS pro_waitlist/);
    assert.match(saved.sql, /^INSERT OR IGNORE INTO pro_waitlist/);
    assert.deepEqual(saved.values.slice(0, 2), ["ana@example.com", "flapboard"]);

    for (const bad of [
      undefined,
      7,
      "",
      "ana",
      "ana@example",
      "a b@example.com",
      `${"a".repeat(250)}@b.co`,
    ]) {
      assert.equal((await join(bad)).status, 400);
    }
    assert.equal(sent.length, 2);
    const get = await handlePro(new Request(`${SITE}/api/pro/waitlist`), { DB }, "flapboard", SITE);
    assert.equal(get!.status, 405);

    const lost = await join("ana@example.com", {});
    assert.equal(lost.status, 503);
    assert.match(((await lost.json()) as { message: string }).message, /could not save/);
  });

  it("sends a browser without JavaScript back to the page", async () => {
    const run = async () => {};
    const DB = { prepare: () => ({ bind: () => ({ bind: () => assert.fail(), run }), run }) };
    const form = new Request(`${SITE}/api/pro/waitlist`, {
      method: "POST",
      body: new URLSearchParams({ email: "ana@example.com" }),
    });
    const res = await handlePro(form, { DB }, "flapboard", SITE);
    assert.equal(res!.status, 303);
    assert.equal(res!.headers.get("Location"), "/#pro-noted");
  });

  it("shows every plan with its price, and says that nothing is on sale", () => {
    for (const app of Object.keys(PRO_PLANS) as SuiteApp[]) {
      const html = proSection(app);
      assert.ok(PRO_PLANS[app].priceEur >= 19 && PRO_PLANS[app].priceEur <= 29);
      assert.ok(html.includes(`&euro;${PRO_PLANS[app].priceEur}</strong> once`));
      assert.ok(html.includes(`&euro;${SUITE_PASS.priceEur}</strong> a year`));
      assert.ok(html.includes("&euro;173"));
      assert.ok(html.includes("not on sale yet"));
      assert.ok(html.includes('action="/api/pro/waitlist"'));
      assert.equal(html.includes("MIT licence"), PRO_PLANS[app].mit);
      assert.doesNotMatch(html, /style=|<script|onclick|mailto:/);
    }
  });
});
