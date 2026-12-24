import assert from "node:assert/strict";
import test from "node:test";
import { advise, asMarkdown, describeMove, EXAMPLES, findLinks, outcome, steps } from "./links.ts";

const byTarget = (part: string) => EXAMPLES.find((r) => r.target.includes(part))!;

test("finds links in HTML, Markdown, plain text and bare domains, once each", () => {
  const { links, relative } = findLinks(`
    <a class="x" href="https://a.example/one?x=1&amp;y=2#part">https://a.example/one?x=1&y=2</a>
    <a href='//cdn.example/file'>two</a> <a href=/about>about</a> <a href="#top">top</a>
    <a href="mailto:me@a.example">mail</a> <a data-href="https://no.example/">no</a>
    [wiki](https://b.example/Link_(chain)) and [local](../page) and <https://c.example/>.
    See https://d.example/x, or (https://e.example/y).
bare.example/path
    just a sentence. Another one
  `);
  assert.deepEqual(links, [
    "https://a.example/one?x=1&y=2",
    "https://cdn.example/file",
    "https://no.example/",
    "https://b.example/Link_(chain)",
    "https://c.example/",
    "https://d.example/x",
    "https://e.example/y",
    "https://bare.example/path",
  ]);
  assert.equal(relative, 2);
});

test("passwords in an address are never passed on", () => {
  assert.deepEqual(findLinks("https://me:secret@a.example/x").links, ["https://a.example/x"]);
});

test("hostile input stays fast", () => {
  const start = performance.now();
  for (const part of ["<a ", "<a href=", "](", "a.", "https://(", "((((", "a-"]) {
    findLinks(part.repeat(100_000));
  }
  assert.ok(performance.now() - start < 2000, `${performance.now() - start} ms`);
});

test("the examples cover every outcome", () => {
  assert.deepEqual(EXAMPLES.map(outcome), [
    "look",
    "broken",
    "broken",
    "look",
    "moved",
    "broken",
    "works",
  ]);
});

test("a permanent chain is replaced by its last address", () => {
  const advice = advise(byTarget("/blog"));
  assert.equal(advice.replacement, "https://www.example.com/blog/");
  assert.match(advice.text, /3 requests, 276 ms/);
});

test("a temporary redirect is left alone, also behind a permanent one", () => {
  assert.equal(advise(byTarget("/sale")).replacement, undefined);
  const mixed = structuredClone(byTarget("/blog"));
  mixed.hops[1].status = 302;
  assert.equal(advise(mixed).replacement, "https://example.com/blog");
});

test("broken targets and plain HTTP never get a replacement", () => {
  for (const part of ["/v1/setup", "/account", "/download", "partner"]) {
    assert.equal(advise(byTarget(part)).replacement, undefined, part);
  }
});

test("a loop is cut where it starts to repeat", () => {
  const list = steps(byTarget("/account"));
  assert.deepEqual(
    list.map((s) => s.code),
    ["302", "301", "Loop"],
  );
  assert.match(list[2].note, /Back at step 1/);
});

test("a name that does not exist gives one failed step", () => {
  assert.deepEqual(
    steps(byTarget("partner")).map((s) => [s.code, s.level]),
    [["DNS", "fail"]],
  );
});

test("says what each redirect changes", () => {
  const move = (url: string, location: string, status = 301) =>
    describeMove({ url, location, status, ms: 1, hsts: false });
  assert.equal(
    move("http://a.example/x", "https://www.a.example/x/"),
    "Moved for good: switches to HTTPS, adds www, adds a slash.",
  );
  assert.equal(
    move("https://a.example/", "http://b.example/", 307),
    "Moved for now: drops to plain HTTP, goes to b.example.",
  );
  assert.equal(
    move("https://a.example/", "https://a.example/"),
    "Moved for good: points back at itself.",
  );
});

test("the Markdown table has one row per link and escapes pipes", () => {
  const report = structuredClone(byTarget("/blog"));
  report.target = "https://a.example/?q=a|b";
  const rows = asMarkdown([report]).split("\n");
  assert.equal(rows.length, 3);
  assert.ok(rows[2].includes("a\\|b"));
});
