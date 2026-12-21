// Unit test for playground/src/lsp-monaco.js, with Monaco and the language
// server faked: what `bindWadoLsp` promises holds whatever the server answers.
//
// Usage: node playground/test-lsp-monaco.mjs

import { bindWadoLsp } from "./src/lsp-monaco.js";

/** A Monaco that keeps the providers registered with it. */
function fakeMonaco() {
  const providers = {};
  const register = (name) => (_lang, provider) => (providers[name] = provider);
  return {
    providers,
    editor: { setModelMarkers: () => {} },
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

const editor = {
  getModel: () => ({ getValue: () => "", onDidChangeContent: () => {}, uri: "file:///playground.wado" }),
};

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
  const served = bindWadoLsp(monaco, editor, { lsp: failing(method, exited), legend });
  await monaco.providers.tokens.provideDocumentSemanticTokens().catch(() => {});
  await monaco.providers.hints.provideInlayHints(null, range).catch(() => {});
  const settled = await Promise.race([served.then(() => true), new Promise((r) => setTimeout(r, 100, false))]);
  console.log(`${settled ? "✅" : "❌"} served settles when ${method} ${exited ? "throws" : "fails"}`);
  if (!settled) failed++;
}
process.exit(failed ? 1 : 0);
