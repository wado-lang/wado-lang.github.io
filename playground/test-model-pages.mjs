// Test of the model pages' download over a bad connection: drives /gpt2/ in
// Chromium against a server that drops, stalls and refuses on demand. The model
// is a few MB of noise and the component a stub, so it builds nothing.
//
// Usage: node playground/test-model-pages.mjs
// Requires playground/node_modules and a Chromium/Chrome 137+ (CHROME_PATH
// overrides autodetection).

import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { chromium, LAUNCH, MIME, ROOT } from "./test-browser.mjs";

const WEIGHTS = randomBytes(4_000_000);
const SHA256 = createHash("sha256").update(WEIGHTS).digest("hex");
/** As the real runtime does, it imports a module and fetches Wasm of its own, once. */
const RUNTIME = `import { blobUrl } from "./helper.js";
  const tool = WebAssembly.compileStreaming(fetch(new URL("./tool.wasm", import.meta.url)));
  export async function transpileToModule() {
    await tool;
    return blobUrl(\`
      const trapped = self.traps;
      self.traps = false;
      export const gpt2web = {
        load() {
          if (trapped) throw new Error("out of memory");
        },
        positions: () => 64,
        encode: (text) => [...text].map((c) => c.charCodeAt(0)),
        decode: (ids) => String.fromCharCode(...ids),
        nextToken: () => 33,
      };
    \`);
  }
`;
const HELPER = `
  export const blobUrl = (source) => URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
`;
const EMPTY_WASM = Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);

/** How the server answers for the weights: how many bytes it sends before
 * `then` it ends as asked, or drops or goes silent. */
let weights = { send: Infinity, then: "end" };
let served = WEIGHTS;
/** What the server does to connections for a path: `drop`, `hang` or `missing`. */
let faults = {};
let ranges = [];

const FIXED = {
  "/gpt2/model.json": [
    "application/json",
    () => JSON.stringify({ url: `http://127.0.0.1:${host.address().port}/`, sha256: SHA256, bytes: WEIGHTS.length }),
  ],
  "/gpt2/gpt2web.wasm": ["application/wasm", () => "stub"],
  "/playground/runtime/playground.js": ["text/javascript", () => RUNTIME],
  "/playground/runtime/helper.js": ["text/javascript", () => HELPER],
  "/playground/runtime/tool.wasm": ["application/wasm", () => EMPTY_WASM],
};

const server = createServer(async (req, res) => {
  let path = new URL(req.url, "http://x").pathname;
  if (faults[path] === "hang") return;
  if (faults[path] === "drop") {
    res.destroy();
    return;
  }
  if (path.endsWith("/")) path += "index.html";
  try {
    if (faults[path] === "missing") throw new Error("missing");
    const [type, body] = FIXED[path] ?? [MIME[extname(path)], await readFile(join(ROOT, path)).then((b) => () => b)];
    res.writeHead(200, { "content-type": type, "cache-control": "max-age=600" });
    res.end(body());
  } catch {
    res.writeHead(404);
    res.end();
  }
});
/** The host of the weights: another origin, as Hugging Face is, which answers no
 * preflight. */
const host = createServer((req, res) => {
  const from = Number(/^bytes=(\d+)-$/.exec(req.headers.range ?? "")?.[1] ?? 0);
  ranges.push(from);
  const rest = served.subarray(from);
  const status = req.method === "OPTIONS" ? 405 : from ? 206 : 200;
  res.writeHead(status, { "content-length": rest.length, "access-control-allow-origin": "*" });
  const { send, then } = weights;
  res.write(rest.subarray(0, send), () => {
    if (then === "drop") res.destroy();
  });
  if (then === "end") res.end();
});
await Promise.all([server, host].map((s) => new Promise((r) => s.listen(0, r))));
const url = `http://127.0.0.1:${server.address().port}/gpt2/`;

let failed = 0;
const check = (name, pass, detail) => {
  console.log(`${pass ? "✅" : "❌"} ${name}: ${detail}`);
  if (!pass) failed++;
};

const browser = await chromium.launch(LAUNCH);

/** A page of its own profile, or of `context`'s. */
async function open(context) {
  const page = await (context ?? (await browser.newContext())).newPage();
  page.on("pageerror", (e) => check("no page error", false, e.message));
  await page.goto(url);
  return page;
}

const text = (page, id) => page.textContent(`#${id}`);

/** Waits until the element `id` reads as `pattern`, and reports whether it did. */
async function reads(name, page, id, pattern, timeout = 10_000) {
  const matched = await page
    .waitForFunction(
      ([id, source]) => new RegExp(source).test(document.getElementById(id).textContent),
      [id, pattern.source],
      { timeout },
    )
    .then(() => true, () => false);
  check(name, matched, JSON.stringify(await text(page, id)));
}

/** The buttons a reader can press. */
const pressable = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("button")]
      .filter((b) => b.closest("section") && !b.disabled && b.offsetParent)
      .map((b) => b.id)
      .join(" "),
  );
async function offers(name, page, ids) {
  const offered = await pressable(page);
  check(name, offered === ids, `pressable: ${offered || "none"}`);
}

try {
  // A dropped connection goes on from where it stopped.
  weights = { send: 1_500_000, then: "drop" };
  let page = await open();
  await reads("a first visit offers the download with its size", page, "load", /^Download the model \(4 MB\)$/);
  await offers("only the download can be pressed", page, "load");
  await page.click("#load");
  await reads("a drop is said, with the next attempt", page, "load-status", /reconnecting in \d+ s/);
  await offers("a download can be paused", page, "load");
  weights = { send: Infinity, then: "end" };
  await reads("it goes on by itself, and loads", page, "load-status", /^Ready in \d+ s\. The model reads up to 64 tokens\.$/);
  check("it asks only for the rest", ranges.length > 1 && ranges.at(-1) > 0, `ranges=${ranges}`);
  await offers("a loaded model can be asked, or its copy deleted", page, "delete generate");

  await page.fill("#prompt", "");
  await offers("an empty prompt cannot be sent", page, "delete");
  await page.fill("#prompt", "Hi");
  await page.fill("#steps", "0");
  await offers("a count out of range cannot be sent", page, "delete");
  await page.fill("#steps", "3");
  await page.click("#generate");
  await reads("it generates", page, "output", /^Hi!!!$/);

  // A saved model needs no download, in any tab.
  ranges = [];
  const context = page.context();
  await page.close();
  page = await open(context);
  await reads("a later visit offers the saved copy", page, "load", /^Load the model$/);
  await page.click("#load");
  await reads("which loads", page, "load-status", /^Ready/);
  check("without a download", ranges.length === 0, `ranges=${ranges}`);
  await page.dblclick("#delete");
  await reads("a loaded model's copy can be deleted", page, "load-status", /^Deleted/);
  await offers("and the model still works", page, "generate");
  await page.reload();
  await reads("after which a visit downloads again", page, "load", /^Download the model \(4 MB\)$/);

  // A pause keeps what has arrived, across a reload.
  weights = { send: 1_500_000, then: "hang" };
  await page.click("#load");
  await reads("silence is said", page, "load-status", /no data for \d+ s/);
  await page.click("#load");
  await reads("a pause offers the rest", page, "load", /^Resume the download \([23] MB left\)$/);
  await reads("and says what is saved", page, "load-status", /saved in your browser/);
  await page.reload();
  await reads("a reload offers it too", page, "load", /^Resume the download \([23] MB left\)$/);
  await page.click("#load");
  await reads("a silent connection is given up", page, "load-status", /reconnecting/, 25_000);
  const second = await open(context);
  await reads("a second tab sees what is saved", second, "load", /^Resume/);
  await second.click("#load");
  await reads("but leaves the download to the first", second, "load-status", /another tab is downloading/);
  weights = { send: Infinity, then: "end" };
  await reads("the first goes on", page, "load-status", /^Ready/, 30_000);
  ranges = [];
  await second.click("#load");
  await reads("the second then loads what the first saved", second, "load-status", /^Ready/);
  check("without a download of its own", ranges.length === 0, `ranges=${ranges}`);

  // Going offline, and coming back.
  weights = { send: 1_000_000, then: "drop" };
  page = await open();
  await page.click("#load:enabled");
  await reads("a drop, before going offline", page, "load-status", /reconnecting/);
  await page.context().setOffline(true);
  await reads("being offline is said", page, "load-status", /offline, retry in \d+ s/, 20_000);
  weights = { send: Infinity, then: "end" };
  await page.context().setOffline(false);
  await reads("it goes on once back online", page, "load-status", /^Ready/, 40_000);

  // The component is part of the download, and its failures are not final.
  for (const [path, fault, said] of [
    ["/gpt2/gpt2web.wasm", "drop", /^Fetching the program .* reconnecting/],
    ["/playground/runtime/playground.js", "drop", /^Fetching the program .* reconnecting/],
    ["/playground/runtime/helper.js", "hang", /^Fetching the program .* no data/],
    ["/playground/runtime/tool.wasm", "drop", /^Fetching the program .* reconnecting/],
  ]) {
    faults = { [path]: fault };
    page = await open();
    await page.click("#load:enabled");
    await reads(`${path}: a ${fault} is said`, page, "load-status", said);
    await offers("with nothing to pause", page, "");
    faults = {};
    await reads("it goes on", page, "load-status", /^Ready/, 30_000);
  }

  faults["/playground/runtime/playground.js"] = "missing";
  page = await open();
  await page.click("#load:enabled");
  await reads("a missing file is named", page, "load-status", /playground\.js: HTTP 404$/);

  // A pause of the weights leaves the program's download be.
  faults = { "/playground/runtime/tool.wasm": "drop" };
  weights = { send: 1_000_000, then: "hang" };
  page = await open();
  await page.click("#load:enabled");
  await reads("the weights are on their way", page, "load-status", /^Downloading 1 \/ 4 MB/);
  await page.click("#load");
  await reads("they are paused", page, "load", /^Resume/);
  weights = { send: Infinity, then: "end" };
  await page.click("#load");
  await reads("and resumed, with the program still to come", page, "load-status", /^Fetching the program/);
  faults = {};
  await reads("which comes too", page, "load-status", /^Ready/, 20_000);

  // A component that trapped is not called again.
  faults = {};
  page = await open();
  await page.waitForSelector("#load:enabled");
  await page.workers()[0].evaluate(() => (self.traps = true));
  await page.click("#load:enabled");
  await reads("a trap is said", page, "load-status", /^out of memory$/);
  await page.click("#load:enabled");
  await reads("the next try is on a new component", page, "load-status", /^Ready/);

  // A file that is not the model is refused, and not kept.
  served = Buffer.from(WEIGHTS).fill(0, 100, 200);
  page = await open();
  await page.click("#load:enabled");
  await reads("a wrong file is refused", page, "load-status", /SHA-256 is/);
  await reads("and offered from the start", page, "load", /^Download the model \(4 MB\)$/);
  served = WEIGHTS;

  // A browser that refuses storage still runs the model.
  page = await (await browser.newContext()).newPage();
  await page.route("**/assets/model-download.js", async (route) => {
    const source = await readFile(join(ROOT, "assets/model-download.js"), "utf8");
    const refusal = "navigator.storage.getDirectory = () => Promise.reject(new Error('refused'));\n";
    await route.fulfill({ contentType: "text/javascript", body: refusal + source });
  });
  await page.goto(url);
  await page.click("#load:enabled");
  await reads("a model that cannot be saved still loads, and says so", page, "load-status", /^Ready.*did not save it/);
  await offers("and offers no copy to delete", page, "generate");

  // On a phone a progress line stays one line, so nothing below it moves.
  page = await (await browser.newContext({ viewport: { width: 360, height: 800 } })).newPage();
  await page.goto(url);
  await page.waitForSelector("#load:enabled");
  const trouble = [
    { rate: 18_000_000, quiet: 0, retry: 0 },
    { rate: 400_000, quiet: 0, retry: 0 },
    { rate: 0, quiet: 15, retry: 0 },
    { rate: 0, quiet: 0, retry: 30 },
  ];
  const messages = trouble.flatMap((state) => [
    { type: "progress", stage: "download", done: 200e6, total: 655e6, ...state },
    { type: "progress", stage: "program", received: 9.1e6, ...state },
    { type: "progress", stage: "inspect", ...state },
  ]);
  for (const online of [true, false]) {
    await page.context().setOffline(!online);
    const wrapped = await page.evaluate(async (messages) => {
      const { modelPage } = await import("/assets/model-page.js");
      const worker = { postMessage() {} };
      const never = new Promise(() => {});
      modelPage({ worker, loading: "", ready: () => "", valid: () => true, request() {}, show: () => "", missing: never });
      const status = document.getElementById("load-status");
      const range = document.createRange();
      return messages
        .map((data) => {
          worker.onmessage({ data });
          range.selectNodeContents(status);
          return { text: status.textContent, lines: new Set([...range.getClientRects()].map((r) => r.top)).size };
        })
        .filter(({ lines }) => lines !== 1);
    }, messages);
    check(`progress is one line on a phone, ${online ? "online" : "offline"}`, !wrapped.length, JSON.stringify(wrapped));
  }

  // A worker that did not arrive.
  page = await (await browser.newContext()).newPage();
  await page.route("**/assets/model-worker.js", (route) => route.abort());
  await page.goto(url);
  await reads("a page that did not load whole says so", page, "load-status", /did not load whole\. Reload/);
  await offers("and offers nothing", page, "");
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
