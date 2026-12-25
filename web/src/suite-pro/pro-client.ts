/* The browser half of the Pro section. Without it, or while sales are closed, the buttons write an email. */
const ORDER_SLOT = "iglustar_pro_order";
const PROOF_SLOT = "iglustar_pro_proof";
const OPEN_NOTE =
  "You pay Stripe, and your licence key appears here right after. You can change your mind within 14 days.";

async function api<T>(path: string, body?: unknown): Promise<T> {
  const init = body && {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
  const res = await fetch(path, init || undefined);
  const data = (await res.json()) as T & { message?: string };
  if (!res.ok) throw new Error(data.message);
  return data;
}

/** The Stripe session that paid, taken out of the address bar so it does not end up in a shared link. */
function readSession(): { session: string | null; justPaid: boolean } {
  const url = new URL(window.location.href);
  const session = url.searchParams.get("pro_session");
  try {
    if (session) {
      url.searchParams.delete("pro_session");
      window.history.replaceState(window.history.state, "", url);
      localStorage.setItem(ORDER_SLOT, session);
    }
    return { session: session ?? localStorage.getItem(ORDER_SLOT), justPaid: session !== null };
  } catch {
    return { session, justPaid: session !== null };
  }
}

/** Made once per browser. Only this browser can fetch the licence key of an order it placed. */
function readSecret(): string {
  try {
    const known = localStorage.getItem(PROOF_SLOT);
    if (known) return known;
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const secret = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    localStorage.setItem(PROOF_SLOT, secret);
    return secret;
  } catch {
    throw new Error(
      "Your browser blocks storage for this site, and your licence key needs it. Nothing was charged.",
    );
  }
}

/** Brings the section inside `root` to life. Returns a function that undoes it. */
export function startPro(root: HTMLElement): () => void {
  const find = <T extends HTMLElement>(name: string) =>
    root.querySelector<T>(`[data-pro-${name}]`)!;
  const note = find("note");
  const code = find("code");
  const copy = find<HTMLButtonElement>("copy");
  const buttons = [...root.querySelectorAll<HTMLAnchorElement>("[data-pro-buy]")];
  const failed = (error: unknown) => {
    note.textContent =
      (error instanceof Error && error.message) || "That did not work. Please try again.";
  };

  async function showLicence(session: string): Promise<void> {
    const { key, renews } = await api<{ key: string; renews: string | null }>("/api/pro/license", {
      session,
      secret: readSecret(),
    });
    code.textContent = key;
    find("until").textContent = renews
      ? `It is paid until ${new Date(renews).toLocaleDateString()}. Come back here after it renews for the next one.`
      : "It does not expire. Keep a copy somewhere safe.";
    find("key").hidden = false;
    note.textContent = "Thank you. Paste the key into the app, under Pro.";
  }

  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(code.textContent ?? "");
      copy.textContent = "Copied";
    } catch {
      copy.textContent = "Select the key and copy it";
    }
  };
  copy.addEventListener("click", onCopy);

  let open = false;
  const onBuy = async (event: Event) => {
    if (!open) return;
    event.preventDefault();
    const item = (event.currentTarget as HTMLElement).dataset.proBuy;
    try {
      window.location.assign(
        (await api<{ url: string }>("/api/pro/checkout", { item, secret: readSecret() })).url,
      );
    } catch (error) {
      failed(error);
    }
  };
  for (const button of buttons) button.addEventListener("click", onBuy);

  const { session, justPaid } = readSession();
  if (session) {
    void showLicence(session)
      .catch(failed)
      .finally(() => justPaid && note.scrollIntoView({ block: "center" }));
  }

  const seen = new IntersectionObserver(
    (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      seen.disconnect();
      void api<{ sale: "open" | "test" | "closed" }>("/api/pro")
        .then(({ sale }) => {
          open = sale !== "closed";
          if (!open) return;
          for (const button of buttons) button.textContent = button.dataset.proLabel ?? "";
          if (!session)
            note.textContent = sale === "test" ? "Test checkout. No real money moves." : OPEN_NOTE;
        })
        .catch(() => {
          // The server is out of reach: the buttons keep writing an email
        });
    },
    { rootMargin: "600px" },
  );
  seen.observe(root);

  return () => {
    seen.disconnect();
    copy.removeEventListener("click", onCopy);
    for (const button of buttons) button.removeEventListener("click", onBuy);
  };
}
