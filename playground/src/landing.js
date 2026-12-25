// The live snippet of the landing page and the posts. The page shows each snippet
// as Sheaf baked it, and loads this bundle only when a reader presses Run: the
// program runs in the browser, as on the playground page, and the baked code
// becomes an editor backed by the real wado-lsp. The editor takes its look from
// the baked code, so the swap changes nothing a reader sees.

import { createWadoEditor, monaco } from "./wado-monaco.js";
import { wadoLanguageConfiguration, wadoPaperTheme } from "./wado-monarch.js";
import { bindWadoLsp, startWadoLsp } from "./lsp-monaco.js";
import { loadRunner, wireRunPanel } from "./run-panel.js";

const RUNTIME = new URL("./runtime/", import.meta.url);
const THEME = "wado-landing";

// Brackets take their token's colour, as in the baked code, not a pair's.
monaco.languages.setLanguageConfiguration("wado", { ...wadoLanguageConfiguration, colorizedBracketPairs: [] });

let starting = null; // the promise of the server, or null to start one
let started = null; // that server, once it is up

/**
 * The language server every live snippet shares, or null if it fails to start.
 * A server that failed to start or has crashed is replaced for the next snippet
 * to go live.
 */
function sharedServer() {
  if (started?.lsp.exited) starting = started = null;
  starting ??= startWadoLsp(RUNTIME).then(
    (server) => (started = server),
    (err) => {
      console.error(err);
      return (starting = null);
    },
  );
  return starting;
}

/** The source a baked snippet shows: its code without the inlay hints. */
function bakedSource(code) {
  const copy = code.cloneNode(true);
  for (const hint of copy.querySelectorAll(".lsp-inlay")) hint.remove();
  return copy.textContent;
}

/** A computed `rgb(r, g, b)` as Monaco's `rrggbb`. */
function hex(rgb) {
  return rgb
    .match(/\d+/g)
    .slice(0, 3)
    .map((n) => Number(n).toString(16).padStart(2, "0"))
    .join("");
}

/** The computed style of a span of `className` inside `code`. */
function probe(code, className) {
  const span = document.createElement("span");
  span.className = className;
  code.append(span);
  const { color, backgroundColor, fontStyle, fontWeight, fontSize } = getComputedStyle(span);
  span.remove();
  return { color, backgroundColor, fontStyle, fontWeight, fontSize };
}

/**
 * A Monaco theme drawn from the baked code's stylesheet: each token type takes
 * what its `st-*` class gives it, and the inlay hints what `.lsp-inlay` does,
 * so the page's CSS is the one palette both views read. The types are the
 * server's `legendTypes` and those Wado's Monarch tokenizer emits, which
 * colours the code where the server has not.
 */
function themeFromPage(code, legendTypes) {
  const text = hex(probe(code, "").color);
  const monarchTypes = wadoPaperTheme.rules.map((rule) => rule.token.split(".")[0]);
  const rules = [...new Set([...legendTypes, ...monarchTypes])].map((type) => {
    const s = probe(code, `st-${type}`);
    const fontStyle = [s.fontStyle === "italic" ? "italic" : "", Number(s.fontWeight) >= 600 ? "bold" : ""]
      .filter(Boolean)
      .join(" ");
    return { token: type, foreground: hex(s.color), fontStyle };
  });
  const inlay = probe(code, "lsp-inlay");
  return {
    base: "vs",
    inherit: false,
    rules: [{ token: "", foreground: text }, ...rules],
    colors: {
      ...wadoPaperTheme.colors,
      "editor.background": `#${hex(getComputedStyle(code.parentElement).backgroundColor)}`,
      "editor.foreground": `#${text}`,
      "editorInlayHint.foreground": `#${hex(inlay.color)}`,
      "editorInlayHint.background": `#${hex(inlay.backgroundColor)}`,
    },
  };
}

/**
 * Editor options that lay the code out as the baked code is: the text as
 * `code` draws it, the space around it as `pre` frames it.
 */
function geometryFromPage(pre, code) {
  const text = getComputedStyle(code);
  const frame = getComputedStyle(pre);
  // The height a sideways scrollbar takes below the baked code, wherever it
  // takes any: none where it overlays the code, as on a phone.
  const scroller = pre.cloneNode(false);
  scroller.style.overflowX = "scroll";
  pre.after(scroller);
  const bar = scroller.offsetHeight - scroller.clientHeight - parseFloat(frame.borderTopWidth) - parseFloat(frame.borderBottomWidth);
  scroller.remove();
  return {
    scrollbar: {
      vertical: "hidden",
      horizontal: bar ? "auto" : "hidden",
      horizontalScrollbarSize: bar,
      alwaysConsumeMouseWheel: false,
    },
    fontFamily: text.fontFamily,
    fontSize: parseFloat(text.fontSize),
    lineHeight: parseFloat(text.lineHeight),
    padding: { top: parseFloat(frame.paddingTop), bottom: parseFloat(frame.paddingBottom) },
    lineDecorationsWidth: parseFloat(frame.paddingLeft),
    inlayHints: { fontSize: parseFloat(probe(code, "lsp-inlay").fontSize), padding: true },
  };
}

/**
 * Hide the lines of `editor` outside `snippet`'s window whenever the page does:
 * unless the snippet is `whole`, which its button switches. The window follows
 * the reader's edits, and an error or the cursor outside it brings the whole
 * program out.
 */
function keepWindow(editor, snippet) {
  if (!snippet.dataset.window) return;
  const button = snippet.querySelector(".all-btn");
  const model = editor.getModel();
  const [first, last] = snippet.dataset.window.split("-").map(Number);
  const tracked = editor.createDecorationsCollection([
    { range: new monaco.Range(first, 1, last, model.getLineMaxColumn(last)), options: { description: "window" } },
  ]);
  const isWhole = () => snippet.classList.contains("whole");
  const isOutside = (line) => {
    const shown = tracked.getRange(0);
    return line < shown.startLineNumber || line > shown.endLineNumber;
  };
  const apply = () => {
    const outside = [];
    if (!isWhole()) {
      for (let line = 1; line <= model.getLineCount(); line++) {
        if (isOutside(line)) outside.push(new monaco.Range(line, 1, line, 1));
      }
      // Before its line is hidden, or the cursor would bring it out again.
      if (isOutside(editor.getPosition().lineNumber)) editor.setPosition(tracked.getRange(0).getStartPosition());
    }
    // Not in Monaco's published types: it is what folding hides lines with.
    editor.setHiddenAreas(outside);
  };
  const reach = (lines) => {
    if (!isWhole() && lines.some(isOutside)) button.click();
  };
  apply();
  button.addEventListener("click", apply);
  editor.onDidChangeModelContent(apply);
  editor.onDidChangeCursorPosition(({ position }) => reach([position.lineNumber]));
  monaco.editor.onDidChangeMarkers((uris) => {
    if (!uris.some((uri) => uri.toString() === model.uri.toString())) return;
    const errors = monaco.editor
      .getModelMarkers({ resource: model.uri })
      .filter((m) => m.severity === monaco.MarkerSeverity.Error);
    reach(errors.map((m) => m.startLineNumber));
  });
}

/**
 * Run `snippet`'s program, and replace its baked code with an editor on the
 * real language server once the server is up. The editor grows with its
 * content, so the page scrolls rather than the editor. A failed load of the
 * runner leaves the snippet baked, and Run can try again. `report` gets each
 * run's result, its duration, and whether the reader had edited the code, never
 * the code itself.
 */
export async function goLive(snippet, { runButton, stopButton, statusEl, outputEl, report }) {
  const runInWorker = await loadRunner(RUNTIME);
  const pre = snippet.querySelector(".lsp-code");
  const code = pre.querySelector("code");
  const baked = bakedSource(code);
  let source = () => baked;
  const { run, setStatus } = wireRunPanel({
    source: () => source(),
    runInWorker,
    runButton,
    stopButton,
    statusEl,
    outputEl,
    onRun: ({ source, result, ms }) => report(result, { duration_ms: ms, edited: source !== baked }),
  });
  // The program runs on the baked code while the server starts: the baked code
  // already shows what the server would, so it stays until the server can.
  const firstRun = run();
  const server = await sharedServer();

  // The editor is drawn hidden over the baked code, and takes its place only
  // once it shows the server's tokens and hints, as the baked code does.
  monaco.editor.defineTheme(THEME, themeFromPage(code, server?.legend?.tokenTypes ?? []));
  const host = document.createElement("div");
  host.className = "lsp-editor";
  const overlay = { position: "absolute", visibility: "hidden", margin: "0" };
  Object.assign(host.style, overlay, {
    top: `${pre.offsetTop}px`,
    left: `${pre.offsetLeft}px`,
    width: `${pre.offsetWidth}px`,
  });
  snippet.append(host);
  const editor = createWadoEditor(host, source(), {
    ...geometryFromPage(pre, code),
    theme: THEME,
    lineNumbers: "off",
    folding: false,
    glyphMargin: false,
    renderLineHighlight: "none",
    overviewRulerLanes: 0,
    guides: { indentation: false },
    fixedOverflowWidgets: true,
  });
  const fit = () => {
    host.style.height = `${editor.getContentHeight()}px`;
  };
  editor.onDidContentSizeChange(fit);
  keepWindow(editor, snippet);
  fit();
  if (server) await bindWadoLsp(monaco, editor, server);
  else firstRun.then(() => setStatus("language server failed to start", "err"));
  // Monaco tokenizes a hidden editor in the background, after the swap; the
  // code is tokenized now instead, so it never shows uncoloured.
  const model = editor.getModel();
  model.tokenization.forceTokenization(model.getLineCount());
  // Monaco draws the code, and what the providers returned, on its next frame.
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);

  for (const prop of [...Object.keys(overlay), "top", "left", "width"]) host.style[prop] = "";
  pre.replaceWith(host);
  for (const tip of snippet.querySelectorAll(".lsp-tip")) tip.remove();
  source = () => editor.getValue();
  // An action, since `addCommand` binds the key for every editor on the page.
  editor.addAction({
    id: "wado-run",
    label: "Run",
    keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter],
    run,
  });
}
