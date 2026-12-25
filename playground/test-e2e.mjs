// End-to-end smoke test for the /playground/ page: serves the repo root and
// drives a JSPI-capable Chromium through the full stack — Monaco up, LSP
// ready, run the default program, diagnostics on a type error, hover. Then the
// landing page's live snippets: nothing heavy until Run, which runs a snippet
// and turns it into an editor that looks as the baked code did, and runs it
// again once edited. Then a post's program, which is such a snippet too.
//
// Usage: node playground/test-e2e.mjs
// Requires a built page (playground-runtime + playground-build), the baked
// landing page and posts (blog-build), and a Chromium/Chrome 137+ (CHROME_PATH
// overrides autodetection).

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, readdirSync } from "node:fs";
import { join, extname, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(ROOT, "playground") + "/");
const { chromium } = require("playwright-core");

function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const candidates = [
    "/opt/pw-browsers/chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium-browser",
    "/usr/bin/chromium",
  ];
  for (const dir of [process.env.PLAYWRIGHT_BROWSERS_PATH, "/opt/pw-browsers"]) {
    if (dir && existsSync(dir)) {
      for (const d of readdirSync(dir)) {
        candidates.push(join(dir, d, "chrome-linux", "chrome"));
        candidates.push(join(dir, d, "chrome-linux", "headless_shell"));
      }
    }
  }
  const found = candidates.find(existsSync);
  if (!found) throw new Error("no Chromium found; set CHROME_PATH");
  return found;
}

const MIME = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".png": "image/png",
  ".ttf": "font/ttf",
};

// The site root is the landing page as Sheaf baked it, and `/blog/` the rest of
// what it wrote, as the deploy lays them out.
const servedFrom = (path) =>
  path === "/index.html" ? join("_site", "landing", path) : path.replace(/^\/blog\//, "/_site/");

const server = createServer(async (req, res) => {
  try {
    let path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (path.endsWith("/")) path += "index.html";
    const body = await readFile(join(ROOT, servedFrom(path)));
    res.writeHead(200, { "content-type": MIME[extname(path)] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end("not found");
  }
});
await new Promise((r) => server.listen(0, r));
const port = server.address().port;

const BROKEN = `use { println, Stdout } from "core:cli";

export fn run() with Stdout {
    let x: u32 = "oops";
    println("hi");
}
`;

let failed = 0;
const check = (name, pass, detail) => {
  console.log(`${pass ? "✅" : "❌"} ${name}: ${detail}`);
  if (!pass) failed++;
};

// The runs below are not a reader's, so they never reach Google Analytics. A
// proxy would resolve the name itself, past the rule.
const LAUNCH = {
  executablePath: chromePath(),
  args: ["--no-sandbox", "--no-proxy-server", "--host-resolver-rules=MAP www.googletagmanager.com ~NOTFOUND"],
};
const browser = await chromium.launch(LAUNCH);
try {
  const page = await browser.newPage();
  page.on("pageerror", (e) => console.log("[pageerror]", e.message));
  page.on("console", (m) => {
    if (m.type() === "error") console.log("[console.error]", m.text());
  });
  await page.goto(`http://127.0.0.1:${port}/playground/`, { waitUntil: "load" });

  const status = () => page.evaluate(() => document.getElementById("status").textContent);
  const output = () => page.evaluate(() => globalThis.__playground.output());

  await page
    .waitForFunction(() => document.getElementById("status").textContent === "ready", null, { timeout: 120000 })
    .catch(() => {});
  check("language server ready", (await status()) === "ready", `status=${await status()}`);

  await page.click("#run");
  await page
    .waitForFunction(() => globalThis.__playground.output().includes("Hello, world!"), null, { timeout: 180000 })
    .catch(() => {});
  check(
    "run default program",
    (await output()).includes("Hello, world!"),
    `output=${JSON.stringify(await output())} status=${await status()}`,
  );

  await page.evaluate((source) => globalThis.__playground.editor.setValue(source), BROKEN);
  await page
    .waitForFunction(() => globalThis.__playground.monaco.editor.getModelMarkers({}).length > 0, null, {
      timeout: 60000,
    })
    .catch(() => {});
  const markers = await page.evaluate(() =>
    globalThis.__playground.monaco.editor.getModelMarkers({}).map((m) => m.message),
  );
  check("diagnostics on type error", markers.length > 0, JSON.stringify(markers));

  const hover = await page.evaluate(async () => {
    const { editor } = globalThis.__playground;
    editor.setPosition({ lineNumber: 5, column: 6 });
    editor.trigger("test", "editor.action.showHover", {});
    await new Promise((r) => setTimeout(r, 2500));
    return document.querySelector(".monaco-hover-content")?.textContent ?? null;
  });
  check("hover on println", Boolean(hover?.includes("println")), JSON.stringify(hover?.slice(0, 120) ?? null));

  const example = await page.evaluate(async () => {
    const select = document.getElementById("examples");
    const name = "fizzbuzz.wado";
    select.value = name;
    select.dispatchEvent(new Event("change"));
    await new Promise((r) => setTimeout(r, 100));
    return {
      options: select.options.length,
      name,
      loaded: globalThis.__playground.editor.getValue().includes("FizzBuzz"),
    };
  });
  check(
    "load an example",
    example.options > 1 && example.loaded,
    `${example.options - 1} examples, ${example.name} loaded=${example.loaded}`,
  );

  const SHARED = `// shared snippet\nexport fn answer() -> u32 { return 42 }\n`;
  const hash = await page.evaluate(async (source) => {
    globalThis.__playground.editor.setValue(source);
    await globalThis.__playground.share();
    return location.hash;
  }, SHARED);
  const shared = await browser.newPage();
  await shared.goto(`http://127.0.0.1:${port}/playground/${hash}`, { waitUntil: "load" });
  await shared.waitForFunction(() => globalThis.__playground?.editor, null, { timeout: 30000 }).catch(() => {});
  const restored = await shared.evaluate(() => globalThis.__playground.editor.getValue());
  await shared.close();
  check(
    "share round-trips through the URL hash",
    hash.length > 1 && restored === SHARED,
    `hash=${hash.length} chars, restored=${JSON.stringify(restored)}`,
  );

  const landing = await browser.newPage();
  await landing.addInitScript(() => localStorage.setItem("wado-analytics-consent", "accepted"));
  const fetchedBeforeRun = [];
  landing.on("request", (r) => fetchedBeforeRun.push(r.url()));
  await landing.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load" });
  const heavy = fetchedBeforeRun.filter((u) => /\/playground\//.test(u));
  check("landing page loads no toolchain before Run", heavy.length === 0, JSON.stringify(heavy));
  const landingStatus = () => landing.evaluate(() => document.querySelector(".lsp-snippet .lsp-status").textContent);
  await landing.route("**/runtime/runner.js", (route) => route.abort());
  await landing.click(".lsp-snippet .run-btn");
  await landing
    .waitForFunction(() => document.querySelector(".lsp-snippet .lsp-status").textContent.includes("could not"), null, {
      timeout: 60000,
    })
    .catch(() => {});
  const keptBaked = await landing.evaluate(() => Boolean(document.querySelector(".lsp-snippet .lsp-code")));
  check("landing keeps the baked snippet when the toolchain fails to load", keptBaked, `status=${await landingStatus()}`);
  // Where the snippet's parts sit, and how each visible character of its code
  // is drawn: what a reader sees, baked or live.
  const FIRST = "#landing-hello";
  const layout = (page = landing, snippet = FIRST) =>
    page.evaluate(
      (snippet) =>
        [":scope > :first-child", ".lsp-run", ".lsp-output"]
          .map((s) => {
            const { x, y, width, height } = document.querySelector(snippet).querySelector(s).getBoundingClientRect();
            return JSON.stringify({ x: x + scrollX, y: y + scrollY, width, height });
          })
          .join(" "),
      snippet,
    );
  const looks = (page = landing, snippet = FIRST) =>
    page.evaluate((snippet) => {
      const code = document.querySelector(`${snippet} .lsp-code code`);
      const lines = code
        ? [code]
        : [...document.querySelectorAll(`${snippet} .lsp-editor .view-line`)].sort(
            (a, b) => parseFloat(a.style.top) - parseFloat(b.style.top),
          );
      const drawn = [];
      for (const line of lines) {
        const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const parent = walker.currentNode.parentElement;
          if (!parent.checkVisibility()) continue; // outside the program's window
          const s = getComputedStyle(parent);
          const hint = parent.closest(".lsp-inlay, [class*=dyn-rule]") ? " hint" : "";
          const face = `${s.fontSize} ${s.color}${Number(s.fontWeight) >= 600 ? " bold" : ""}${s.fontStyle === "italic" ? " italic" : ""}${hint}`;
          for (const ch of walker.currentNode.data) if (ch.trim()) drawn.push(`${ch} ${face}`);
        }
      }
      return drawn;
    }, snippet);
  // Whether the editor took the baked code's place: a check on the live editor
  // that ran without it would judge the baked code against itself.
  const reached = (page, state) =>
    page.waitForFunction(state, null, { timeout: 180000 }).then(
      () => true,
      () => false,
    );
  const wentLive = (page) => reached(page, () => !document.querySelector("#landing-hello .lsp-code"));
  const runRowHeight = (status, kind) =>
    landing.evaluate(
      ([text, kind]) => {
        const el = document.querySelector(".lsp-snippet .lsp-status");
        const [was, wasClass] = [el.textContent, el.className];
        el.textContent = text;
        el.className = `lsp-status ${kind}`;
        const height = document.querySelector(".lsp-snippet .lsp-run").getBoundingClientRect().height;
        el.textContent = was;
        el.className = wasClass;
        return height;
      },
      [status, kind],
    );
  const longText = `compiling · ${"monomorphize ".repeat(20)}`;
  const [oneLine, longProgress, longResult, longError] = [
    await runRowHeight("starting…", "progress"),
    await runRowHeight(longText, "progress"),
    await runRowHeight(longText, ""),
    await runRowHeight(longText, "err"),
  ];
  check(
    "landing status keeps progress to one line and shows the rest whole",
    longProgress === oneLine && longResult > oneLine && longError > oneLine,
    `one line=${oneLine} long progress=${longProgress} long result=${longResult} long error=${longError}`,
  );
  // Every status the page shows from here on, with whether it is progress.
  await landing.evaluate(() => {
    const el = document.querySelector(".lsp-snippet .lsp-status");
    globalThis.__statuses = [];
    new MutationObserver(() =>
      globalThis.__statuses.push([el.textContent, el.classList.contains("progress")]),
    ).observe(el, { childList: true, characterData: true, subtree: true, attributes: true });
  });
  const bakedLayout = await layout();
  const bakedLooks = await looks();
  await landing.unroute("**/runtime/runner.js");
  await landing.click(".lsp-snippet .run-btn");
  const landingOutput = () => landing.evaluate(() => document.querySelector(".lsp-snippet .lsp-output").textContent);
  await landing
    .waitForFunction(() => document.querySelector(".lsp-snippet .lsp-output").textContent.includes("Hello"), null, {
      timeout: 180000,
    })
    .catch(() => {});
  check("landing Run", (await landingOutput()) === "Hello, world!\n", JSON.stringify(await landingOutput()));
  const ranLayout = await layout();
  const statuses = await landing.evaluate(() => globalThis.__statuses);
  const misclassed = statuses.filter(([text, progress]) => /…$|^compiling · /.test(text) !== progress);
  check(
    "landing marks progress, and only progress, as such",
    statuses.some(([text]) => text.startsWith("done in")) && misclassed.length === 0,
    JSON.stringify(misclassed.length ? misclassed : statuses.map(([t]) => t)),
  );
  const live = await wentLive(landing);
  const liveLayout = await layout();
  check(
    "landing Run moves nothing on the page",
    live && ranLayout === bakedLayout && liveLayout === bakedLayout,
    `live=${live} baked=${bakedLayout} ran=${ranLayout} live=${liveLayout}`,
  );
  // On a phone the code is wider than the snippet, so it scrolls sideways: under
  // a scrollbar that takes no room, as phones draw one, and under one that
  // does, as a desktop may: Playwright hides scrollbars unless told not to.
  const scrolling = await chromium.launch({ ...LAUNCH, ignoreDefaultArgs: ["--hide-scrollbars"] });
  for (const [where, host] of [
    ["a phone", browser],
    ["a screen as narrow whose scrollbars take room", scrolling],
  ]) {
    const phone = await host.newPage({ viewport: { width: 360, height: 780 } });
    await phone.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load" });
    const phoneBaked = await layout(phone);
    const statusOneLine = await phone.evaluate(() => {
      const el = document.querySelector(".lsp-snippet .lsp-status");
      const height = () => el.getBoundingClientRect().height;
      const [whole, text] = [height(), el.textContent];
      el.textContent = "x";
      const line = height();
      el.textContent = text;
      return whole === line;
    });
    await phone.click(".lsp-snippet .run-btn");
    const phoneLive = await wentLive(phone);
    const phoneRan = await reached(phone, () =>
      document.querySelector(".lsp-snippet .lsp-status").textContent.startsWith("done in"),
    );
    const phoneLiveLayout = await layout(phone);
    await phone.close();
    check(
      `landing Run moves nothing on ${where}, where the code scrolls sideways`,
      phoneLive && phoneRan && statusOneLine && phoneLiveLayout === phoneBaked,
      `live=${phoneLive} ran=${phoneRan} status on one line=${statusOneLine} baked=${phoneBaked} live=${phoneLiveLayout}`,
    );
  }
  await scrolling.close();
  const liveLooks = await looks();
  const differs = liveLooks.findIndex((d, i) => d !== bakedLooks[i]);
  check(
    "landing editor draws the code as it was baked",
    live && liveLooks.length === bakedLooks.length && differs < 0,
    `${bakedLooks.length} vs ${liveLooks.length} characters; first difference: ${bakedLooks[differs]} → ${liveLooks[differs]}`,
  );
  // Without the language server the editor still colours the code by its own
  // tokenizer, in the baked code's colours: only the hints and what the server
  // alone tells (a function's bold) are missing.
  const serverless = await browser.newPage();
  await serverless.route("**/runtime/lsp-worker.js", (route) => route.abort());
  await serverless.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load" });
  await serverless.click(".lsp-snippet .run-btn");
  const serverlessLive = await wentLive(serverless);
  const plain = (drawn) => drawn.filter((d) => !d.endsWith(" hint")).map((d) => d.replace(" bold", ""));
  const bakedPlain = plain(bakedLooks);
  const serverlessLooks = plain(await looks(serverless));
  const unlike = serverlessLooks.filter((d, i) => d !== bakedPlain[i]);
  await serverless.close();
  check(
    "landing editor keeps the baked colours without the language server",
    serverlessLive && serverlessLooks.length === bakedPlain.length && unlike.length === 0,
    `live=${serverlessLive}; ${bakedPlain.length} vs ${serverlessLooks.length} characters; ${unlike.length} differ: ${unlike.slice(0, 5).join(", ")}`,
  );
  await landing.click(".lsp-editor .view-lines");
  await landing.keyboard.press("Control+End");
  await landing.keyboard.press("ArrowUp");
  await landing.keyboard.press("End");
  await landing.keyboard.type("\nprintln(`2 + 3 = ${2 + 3}`);");
  await landing.click(".lsp-snippet .run-btn");
  await landing
    .waitForFunction(() => document.querySelector(".lsp-snippet .lsp-output").textContent.includes("5"), null, {
      timeout: 180000,
    })
    .catch(() => {});
  check(
    "landing runs the edited snippet",
    (await landingOutput()) === "Hello, world!\n2 + 3 = 5\n",
    JSON.stringify(await landingOutput()),
  );

  // The other snippets, on the page where the first is already live: each goes
  // live beside it, served for its own code. The contract's output is the
  // report of a broken one, whose text is the compiler's, so its start is held.
  const PRINTS = {
    "landing-serde": "Order { id: 7, qty: 1 }\n".repeat(3),
    "landing-reflect": "word=tea&page=2&exact=true\n",
    "landing-effects": "[101] open\n[102] close\n",
    "landing-match": "stop\nYellow: go\nGreen: go\n",
    "landing-template": `WHERE id = ? AND name = ?\n42\n"' OR 1=1 --"\n`,
    "landing-contract": "5\nContract of average failed",
  };
  const ids = await landing.evaluate(() => [...document.querySelectorAll(".lsp-snippet")].map((s) => s.id));
  check(
    "every landing snippet is tested",
    ids.join() === ["landing-hello", ...Object.keys(PRINTS)].join(),
    ids.join(),
  );
  // The narrowest phone wraps a line soonest, and a wrapped line needs room that
  // `--lines` does not keep. A broken contract's report is longer than its pane.
  const narrow = await browser.newPage({ viewport: { width: 320, height: 780 } });
  await narrow.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load" });
  const grown = await narrow.evaluate(
    (prints) =>
      prints.filter(([id, text]) => {
        const pane = document.querySelector(`#${id} .lsp-output`);
        const kept = pane.getBoundingClientRect().height;
        pane.textContent = text;
        return pane.getBoundingClientRect().height !== kept;
      }),
    Object.entries(PRINTS).filter(([id]) => id !== "landing-contract"),
  );
  const wraps = await narrow.evaluate(() =>
    [...document.querySelectorAll(".lsp-snippet")]
      .filter((snippet) => {
        const status = snippet.querySelector(".lsp-status");
        const whole = status.getBoundingClientRect().height;
        status.textContent = "x";
        return status.getBoundingClientRect().height !== whole;
      })
      .map((snippet) => snippet.id),
  );
  check("every landing status fits one line on the narrowest phone", wraps.length === 0, JSON.stringify(wraps));
  await narrow.close();
  check("every landing output fits its pane on the narrowest phone", grown.length === 0, JSON.stringify(grown));

  // The server the first snippet started is gone by now, as after a crash: the
  // next one to go live needs one that answers.
  const lspWorker = landing.workers().find((w) => w.url().endsWith("/lsp-worker.js"));
  await lspWorker.evaluate(() => postMessage({ type: "error", text: "crashed by the test" }));
  for (const [id, prints] of Object.entries(PRINTS)) {
    const breaks = id === "landing-contract";
    const box = `#${id}`;
    const [wasAt, wasDrawn] = [await layout(landing, box), await looks(landing, box)];
    await landing.click(`${box} .run-btn`);
    const done = await landing
      .waitForFunction(
        (box) =>
          !document.querySelector(`${box} .lsp-code`) &&
          document.querySelector(`${box} .stop-btn`).disabled &&
          !document.querySelector(`${box} .run-btn`).disabled,
        box,
        { timeout: 60000 },
      )
      .then(
        () => true,
        () => false,
      );
    const printed = await landing.evaluate((box) => document.querySelector(`${box} .lsp-output`).textContent, box);
    check(`${id} runs`, done && (breaks ? printed.startsWith(prints) : printed === prints), JSON.stringify(printed));
    const [at, drawn] = [await layout(landing, box), await looks(landing, box)];
    // A broken contract's report is as long as it is; it ends the snippet, so
    // it moves none of the snippet's other parts.
    const parts = (l) => (breaks ? l.split(" ").slice(0, 2).join(" ") : l);
    check(`${id} moves nothing`, parts(at) === parts(wasAt), `baked=${wasAt} live=${at}`);
    const off = drawn.findIndex((d, i) => d !== wasDrawn[i]);
    check(
      `${id} is drawn live as it was baked`,
      drawn.length === wasDrawn.length && off < 0,
      `${wasDrawn.length} vs ${drawn.length} characters; first difference: ${wasDrawn[off]} → ${drawn[off]}`,
    );
  }
  // A post's program is the same snippet, among the blog's own styles.
  const post = await browser.newPage();
  const postFetched = [];
  post.on("request", (r) => postFetched.push(r.url()));
  await post.goto(`http://127.0.0.1:${port}/blog/hello.html`, { waitUntil: "load" });
  const toolchain = postFetched.filter((u) => /\/playground\//.test(u));
  check("a post loads no toolchain before Run", toolchain.length === 0, JSON.stringify(toolchain));
  const PROGRAM = "#post-hello-1";
  const [postAt, postDrawn] = [await layout(post, PROGRAM), await looks(post, PROGRAM)];
  await post.click(`${PROGRAM} .run-btn`);
  const postLive = await reached(post, () => {
    const status = document.querySelector("#post-hello-1 .lsp-status").textContent;
    return !document.querySelector("#post-hello-1 .lsp-code") && status.startsWith("done in");
  });
  const postPrinted = await post.evaluate((box) => document.querySelector(`${box} .lsp-output`).textContent, PROGRAM);
  check("a post's program runs", postLive && postPrinted === "Hello, world!\n", JSON.stringify(postPrinted));
  const [postLiveAt, postLiveDrawn] = [await layout(post, PROGRAM), await looks(post, PROGRAM)];
  await post.close();
  check("a post's program moves nothing", postLiveAt === postAt, `baked=${postAt} live=${postLiveAt}`);
  const postOff = postLiveDrawn.findIndex((d, i) => d !== postDrawn[i]);
  check(
    "a post's program is drawn live as it was baked",
    postLiveDrawn.length === postDrawn.length && postOff < 0,
    `${postDrawn.length} vs ${postLiveDrawn.length} characters; first difference: ${postDrawn[postOff]} → ${postLiveDrawn[postOff]}`,
  );

  // With every snippet live, the shortcut runs the one it is pressed in.
  await landing.evaluate(() => {
    globalThis.__started = new Set();
    for (const s of document.querySelectorAll(".lsp-snippet")) {
      new MutationObserver(() => globalThis.__started.add(s.id)).observe(s.querySelector(".lsp-status"), {
        childList: true,
      });
    }
  });
  await landing.click("#landing-match .view-lines");
  await landing.keyboard.press("Control+Enter");
  await landing
    .waitForFunction(() => globalThis.__started.size > 0, null, { timeout: 10000 })
    .catch(() => {});
  const started = await landing.evaluate(() => [...globalThis.__started]);
  check("landing Ctrl+Enter runs the snippet it is pressed in", started.join() === "landing-match", started.join());
  await landing
    .waitForFunction(() => document.querySelector("#landing-match .stop-btn").disabled, null, { timeout: 60000 })
    .catch(() => {});

  // A program's window: the button switches between it and the whole program,
  // baked and live alike, and an error or the cursor outside it brings the whole
  // program out.
  const WINDOWED = "#landing-template";
  // Monaco draws what changed on its next frame.
  const shownCode = async (page) => {
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    return (await looks(page, WINDOWED)).map((d) => d[0]).join("");
  };
  const switchWindow = async (page) => {
    await page.click(`${WINDOWED} .all-btn`);
    return shownCode(page);
  };
  const cameOut = () => reached(landing, () => document.querySelector("#landing-template").classList.contains("whole"));
  const reader = await browser.newPage();
  await reader.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load" });
  const bakedWindow = await shownCode(reader);
  const bakedAll = await switchWindow(reader);
  const bakedLess = await switchWindow(reader);
  await reader.close();
  const liveAt = await layout(landing, WINDOWED);
  const liveAll = await switchWindow(landing);
  const liveLess = await switchWindow(landing);
  check(
    "a windowed snippet shows its window, and all of it when asked",
    bakedWindow.startsWith("fnsql") && bakedAll.startsWith("use{println") && bakedAll.includes(bakedWindow) && bakedLess === bakedWindow,
    `window=${bakedWindow.length} all=${bakedAll.length} less=${bakedLess.length} characters`,
  );
  check(
    "a live windowed snippet does as the baked one",
    liveAll === bakedAll && liveLess === bakedWindow && (await layout(landing, WINDOWED)) === liveAt,
    `all=${liveAll.length} less=${liveLess.length} characters`,
  );
  // Backspace joins the window's first line to the hidden one above it.
  await landing.locator(`${WINDOWED} .view-line`, { hasText: "fn sql" }).click();
  await landing.keyboard.press("Home");
  await landing.keyboard.press("Backspace");
  const joined = await shownCode(landing);
  await landing.keyboard.press("Control+z");
  const undone = await shownCode(landing);
  check(
    "an edit at the window's edge hides none of its lines",
    joined === bakedWindow && undone === bakedWindow,
    `joined=${joined.slice(0, 20)} undone=${undone.slice(0, 20)}`,
  );
  // `Sql` is declared above the window. "Show less" then hides the line the
  // cursor is on, and stays so.
  await landing.locator(`${WINDOWED} .view-line`, { hasText: "return" }).click();
  await landing.keyboard.press("Home");
  for (const _ of "return S") await landing.keyboard.press("ArrowRight");
  await landing.keyboard.press("F12");
  const jumped = await cameOut();
  const shrunk = await switchWindow(landing);
  check(
    "a jump out of the window brings the whole program out",
    jumped && shrunk === bakedWindow,
    `jumped=${jumped} then ${shrunk.slice(0, 20)}`,
  );
  // The window ends with `let query = …`, which the hidden rest reads.
  await landing.locator(`${WINDOWED} .view-line`, { hasText: "query" }).click();
  await landing.keyboard.press("End");
  await landing.keyboard.press("Shift+Home");
  await landing.keyboard.type("let other = 1;");
  const opened = await cameOut();
  const button = await landing.evaluate((box) => document.querySelector(`${box} .all-btn`).textContent, WINDOWED);
  check("an error outside the window brings the whole program out", opened && button === "Show less", button);

  const eventsOf = (page) =>
    page.evaluate(() => (window.dataLayer ?? []).filter((e) => e[0] === "event").map((e) => [e[1], e[2]]));
  // A reader's choice, in a browser that cannot run: nothing of the analytics
  // loads before Accept, after Decline, or on the next visit after it.
  for (const [choice, reports] of [
    ["decline", []],
    ["accept", [["run_snippet", { snippet: "landing-hello", result: "unsupported" }]]],
  ]) {
    const old = await browser.newPage();
    const asked = [];
    old.on("request", (r) => r.url().includes("google") && asked.push(r.url()));
    await old.addInitScript(() => delete WebAssembly.Suspending);
    await old.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load" });
    await old.click(`${FIRST} .run-btn`);
    const early = [asked.length, (await eventsOf(old)).length];
    await old.click(`.wc-${choice}`);
    await old.click(`${FIRST} .run-btn`);
    const told = await eventsOf(old);
    await old.reload({ waitUntil: "load" });
    const banner = await old.locator("#wado-consent").count();
    await old.close();
    const loads = choice === "accept" ? 2 : 0;
    check(
      `the analytics after ${choice}`,
      early.join() === "0,0" && asked.length === loads && banner === 0 && JSON.stringify(told) === JSON.stringify(reports),
      `before the choice=${early} requests=${asked.join()} banner=${banner} told=${JSON.stringify(told)}`,
    );
  }
  const earlier = await browser.newPage();
  await earlier.addInitScript(() => localStorage.setItem("wado-analytics-consent", "granted"));
  await earlier.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load" });
  const asksAgain = await earlier.evaluate(() => !window.gtag && Boolean(document.querySelector("#wado-consent")));
  await earlier.close();
  check("consent to an earlier banner is asked for again", asksAgain, `${asksAgain}`);
  // What the page tells the analytics of each Run above, first to last.
  const events = await eventsOf(landing);
  const told = events.map(([name, e]) => `${name} ${e.snippet} ${e.result}${e.edited ? " edited" : ""}`);
  const expected = [
    "run_snippet landing-hello load_failed",
    "run_snippet landing-hello ok",
    "run_snippet landing-hello ok edited",
    ...Object.keys(PRINTS).map((id) => `run_snippet ${id} ${id === "landing-contract" ? "error" : "ok"}`),
    "run_snippet landing-match ok",
  ];
  const timed = events.every(([, e]) => (e.result === "load_failed" ? !("duration_ms" in e) : e.duration_ms > 0));
  check("landing reports each Run", told.join() === expected.join() && timed, JSON.stringify(events));
  await landing.close();
} finally {
  await browser.close();
  server.close();
}
process.exit(failed ? 1 : 0);
