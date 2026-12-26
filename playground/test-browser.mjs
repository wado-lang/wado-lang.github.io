// What the browser tests share: the Chromium they drive, how it is launched,
// and the types their servers send.

import { existsSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(ROOT, "playground") + "/");
export const { chromium } = require("playwright-core");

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

export const MIME = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".png": "image/png",
  ".ttf": "font/ttf",
};

// A test's runs are not a reader's, so they never reach Google Analytics. A
// proxy would resolve the name itself, past the rule.
export const LAUNCH = {
  executablePath: chromePath(),
  args: ["--no-sandbox", "--no-proxy-server", "--host-resolver-rules=MAP www.googletagmanager.com ~NOTFOUND"],
};
