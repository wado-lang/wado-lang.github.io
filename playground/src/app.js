// Wado Playground page: Monaco editor (left) backed by wado-lsp, program
// stdout/stderr (right) from the runner worker. The runtime — wasm binaries,
// jco bundle, workers — is staged into ./runtime/ by `mise run
// playground-runtime` and consumed as-is; this bundle owns only the UI.

import { createWadoEditor, jspiSupported, monaco } from "./wado-monaco.js";
import { attachWadoLsp } from "./lsp-monaco.js";
import { loadRunner, wireRunPanel } from "./run-panel.js";
import { encodeSource, sharedSourceFromHash, shareUrl } from "./share.js";

const RUNTIME = new URL("./runtime/", import.meta.url);

const DEFAULT_SOURCE = `#!/usr/bin/env -S wado run
// Hello World in Wado — edit and press Run (Ctrl/Cmd+Enter).

use { println, Stdout } from "core:cli";

export fn run() with Stdout {
    println("Hello, world!");
}
`;

const $ = (id) => document.getElementById(id);
const runButton = $("run");
const stopButton = $("stop");
const shareButton = $("share");
const statusEl = $("status");
const outputEl = $("output");

const narrow = matchMedia("(max-width: 800px)");

const initialSource = (await sharedSourceFromHash()) ?? DEFAULT_SOURCE;

const editor = createWadoEditor($("editor"), initialSource, {
  padding: { top: 12 },
  wordWrap: narrow.matches ? "on" : "off",
});

narrow.addEventListener("change", (e) => editor.updateOptions({ wordWrap: e.matches ? "on" : "off" }));

const runInWorker = await loadRunner(RUNTIME);
const { run, setStatus } = wireRunPanel({ source: () => editor.getValue(), runInWorker, runButton, stopButton, statusEl, outputEl });
editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => jspiSupported && run());

const MAX_SHARE_URL = 8000;

let syncTimer = null;
async function syncHashToEditor() {
  const source = editor.getValue();
  const packed = source === DEFAULT_SOURCE ? "" : await encodeSource(source);
  if (editor.getValue() !== source) return;
  const url = shareUrl(packed);
  if (url !== location.href) history.replaceState(null, "", url);
}
editor.onDidChangeModelContent(() => {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncHashToEditor().catch(() => {}), 300);
});

async function share() {
  const built = encodeSource(editor.getValue()).then(shareUrl);
  let copied = false;
  try {
    await navigator.clipboard.write([
      new ClipboardItem({ "text/plain": built.then((url) => new Blob([url], { type: "text/plain" })) }),
    ]);
    copied = true;
  } catch {
    copied = false;
  }
  const url = await built;
  history.replaceState(null, "", url);
  const note = url.length > MAX_SHARE_URL ? " · long link, may not open everywhere" : "";
  setStatus((copied ? "link copied to clipboard" : "share link is in the address bar") + note);
}

shareButton.addEventListener("click", () => {
  share().catch((err) => {
    console.error(err);
    setStatus("could not build share link", "err");
  });
});

const examplesEl = $("examples");

async function loadExamples() {
  const resp = await fetch(new URL("examples.json", RUNTIME));
  if (!resp.ok) throw new Error(`examples.json: HTTP ${resp.status}`);
  const examples = await resp.json();
  if (!examples.length) return;
  for (const ex of examples) {
    const option = document.createElement("option");
    option.value = ex.name;
    option.textContent = ex.name;
    examplesEl.appendChild(option);
  }
  examplesEl.hidden = false;
  examplesEl.addEventListener("change", () => {
    const ex = examples.find((e) => e.name === examplesEl.value);
    if (ex) editor.setValue(ex.source);
  });
}

loadExamples().catch((err) => console.warn("examples unavailable:", err));

if (jspiSupported) {
  setStatus("starting language server…");
  attachWadoLsp(monaco, editor, RUNTIME)
    .then(() => setStatus("ready"))
    .catch((err) => {
      console.error(err);
      setStatus("language server failed to start", "err");
    });
} else {
  $("banner").hidden = false;
  runButton.disabled = true;
  setStatus("");
}

// Test hook: lets Playwright drive a run and read the state.
globalThis.__playground = { editor, run, share, output: () => outputEl.textContent, monaco };
