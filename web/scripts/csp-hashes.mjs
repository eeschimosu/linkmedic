import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const PLACEHOLDER = "__INLINE_SCRIPT_HASHES__";

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
  );

/** sha256 of every inline script a browser would run. JSON-LD is data, so CSP does not govern it. */
export function inlineScriptHashes(html) {
  const hashes = new Set();
  for (const [, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    if (!body || /\bsrc=/.test(attrs) || /type="application\/(ld\+)?json"/.test(attrs)) continue;
    hashes.add(`'sha256-${createHash("sha256").update(body).digest("base64")}'`);
  }
  return hashes;
}

/**
 * Astro inlines small scripts and its island loader. This allows exactly those by hash, so the
 * Content-Security-Policy needs no 'unsafe-inline' for scripts: the placeholder in public/_headers
 * (and in the server bundle, where there is one) is replaced after each build.
 */
export default function cspHashes() {
  return {
    name: "csp-hashes",
    hooks: {
      "astro:build:done": ({ dir, logger }) => {
        const files = walk(fileURLToPath(dir));
        const hashes = new Set();
        for (const file of files.filter((f) => f.endsWith(".html"))) {
          for (const hash of inlineScriptHashes(readFileSync(file, "utf8"))) hashes.add(hash);
        }
        let replaced = 0;
        for (const file of files.filter((f) => /(^|[\\/])_headers$|\.m?js$/.test(f))) {
          const text = readFileSync(file, "utf8");
          if (!text.includes(PLACEHOLDER)) continue;
          writeFileSync(file, text.replaceAll(PLACEHOLDER, [...hashes].sort().join(" ")));
          replaced += 1;
        }
        if (!replaced) throw new Error(`csp-hashes: ${PLACEHOLDER} was not found in _headers`);
        logger.info(`${hashes.size} inline script hashes written to ${replaced} file(s)`);
      },
    },
  };
}
