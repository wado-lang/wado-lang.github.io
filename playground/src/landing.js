// The landing page's live snippet. The page shows each snippet as Sheaf baked
// it, and loads this bundle only when a reader presses Run: the baked code
// becomes an editor backed by the real wado-lsp, and the program runs in the
// browser, as on the playground page.

import { createWadoEditor, monaco } from "./wado-monaco.js";
import { attachWadoLsp } from "./lsp-monaco.js";
import { loadRunner, wireRunPanel } from "./run-panel.js";

const RUNTIME = new URL("./runtime/", import.meta.url);

/** The source a baked snippet shows: its code without the inlay hints. */
function bakedSource(snippet) {
  const code = snippet.querySelector("code").cloneNode(true);
  for (const hint of code.querySelectorAll(".lsp-inlay")) hint.remove();
  return code.textContent;
}

/**
 * Replace `snippet`'s baked code with an editor holding the same source, wire
 * the panel's buttons to run it, and run it once. The editor grows with its
 * content, so the page scrolls rather than the editor. Everything that can fail
 * to load loads before the snippet changes, so a failed load leaves it baked
 * and Run can try again.
 */
export async function goLive(snippet, { runButton, stopButton, statusEl, outputEl }) {
  const runInWorker = await loadRunner(RUNTIME);
  const source = bakedSource(snippet);
  const host = document.createElement("div");
  host.className = "lsp-editor";
  snippet.querySelector(".lsp-code").replaceWith(host);
  for (const tip of snippet.querySelectorAll(".lsp-tip")) tip.remove();

  const editor = createWadoEditor(host, source, {
    lineNumbers: "off",
    folding: false,
    glyphMargin: false,
    renderLineHighlight: "none",
    overviewRulerLanes: 0,
    scrollbar: { vertical: "hidden", alwaysConsumeMouseWheel: false },
    fixedOverflowWidgets: true,
    padding: { top: 12, bottom: 12 },
  });
  const fit = () => {
    host.style.height = `${editor.getContentHeight()}px`;
  };
  editor.onDidContentSizeChange(fit);
  fit();

  stopButton.hidden = false;
  outputEl.hidden = false;
  const { run, setStatus } = wireRunPanel({ editor, runInWorker, runButton, stopButton, statusEl, outputEl });
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, run);
  // The runner and the language server each load the compiler. Starting the
  // server after the run keeps the first Run from waiting on two downloads at
  // once, and lets the browser's cache answer the second.
  await run();
  attachWadoLsp(monaco, editor, RUNTIME).catch((err) => {
    console.error(err);
    setStatus("language server failed to start", "err");
  });
}
