// Unit test for playground/src/lsp-monaco.js, with Monaco and the language
// server faked: what `bindWadoLsp` promises holds whatever the server answers.
//
// Usage: node playground/test-lsp-monaco.mjs

import { bindWadoLsp, serverOn } from "./src/lsp-monaco.js";

/** A Monaco that keeps the providers registered with it, and each model's markers. */
function fakeMonaco() {
  const providers = {};
  const selectors = {};
  const markers = new Map();
  const register = (name) => (selector, provider) => {
    providers[name] = provider;
    (selectors[name] ??= []).push(selector.pattern);
  };
  return {
    providers,
    selectors,
    markers,
    editor: { setModelMarkers: (model, _owner, list) => markers.set(model, list) },
    languages: {
      registerHoverProvider: register("hover"),
      registerDefinitionProvider: register("definition"),
      registerReferenceProvider: register("references"),
      registerDocumentHighlightProvider: register("highlight"),
      registerDocumentSemanticTokensProvider: register("tokens"),
      registerInlayHintsProvider: register("hints"),
    },
  };
}

function fakeEditor(path) {
  const model = { getValue: () => "", onDidChangeContent: () => {}, uri: { scheme: "inmemory", path } };
  return { getModel: () => model };
}
const editor = fakeEditor("/1");

/**
 * A server that fails `method` and answers everything else with `null`: with
 * an error reply, or, when `exited`, by throwing as `WadoLsp.request` does once
 * its worker is gone.
 */
const failing = (method, exited) => ({
  onNotification: () => {},
  didOpen: () => {},
  request: (m) => {
    if (m !== method) return Promise.resolve(null);
    if (exited) throw new Error("wado-lsp worker has exited");
    return Promise.reject(new Error("-32603: internal error"));
  },
});

const range = {
  getStartPosition: () => ({ lineNumber: 1, column: 1 }),
  getEndPosition: () => ({ lineNumber: 1, column: 1 }),
};
const legend = { tokenTypes: [], tokenModifiers: [] };

let failed = 0;
const cases = ["textDocument/inlayHint", "textDocument/semanticTokens/full"].flatMap((method) => [
  [method, false],
  [method, true],
]);
for (const [method, exited] of cases) {
  const monaco = fakeMonaco();
  const served = bindWadoLsp(monaco, editor, serverOn(failing(method, exited), legend));
  await monaco.providers.tokens.provideDocumentSemanticTokens().catch(() => {});
  await monaco.providers.hints.provideInlayHints(null, range).catch(() => {});
  const settled = await Promise.race([served.then(() => true), new Promise((r) => setTimeout(r, 100, false))]);
  console.log(`${settled ? "✅" : "❌"} served settles when ${method} ${exited ? "throws" : "fails"}`);
  if (!settled) failed++;
}

// Two editors on one server: each is answered for its own document alone.
{
  const handlers = new Map(); // one per method, as WadoLsp keeps them
  const opened = [];
  const lsp = {
    onNotification: (method, handler) => handlers.set(method, handler),
    didOpen: (uri) => opened.push(uri),
    request: () => Promise.resolve(null),
  };
  const monaco = fakeMonaco();
  const shared = serverOn(lsp, legend);
  const editors = [fakeEditor("/1"), fakeEditor("/2")];
  for (const e of editors) bindWadoLsp(monaco, e, shared);
  const at = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };
  for (const uri of opened) {
    handlers.get("textDocument/publishDiagnostics")({ uri, diagnostics: [{ range: at, message: uri }] });
  }
  const shown = editors.map((e) => monaco.markers.get(e.getModel())?.map((m) => m.message).join());
  const routed = opened[0] !== opened[1] && shown.join() === opened.join();
  console.log(`${routed ? "✅" : "❌"} diagnostics reach the editor they are about: ${JSON.stringify(shown)}`);
  if (!routed) failed++;
  const own = Object.values(monaco.selectors).every((patterns) => patterns.join() === "/1,/2");
  console.log(`${own ? "✅" : "❌"} each provider answers for one model: ${JSON.stringify(monaco.selectors)}`);
  if (!own) failed++;
}
process.exit(failed ? 1 : 0);
