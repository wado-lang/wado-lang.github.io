// Wires the wado-lsp worker (runtime/lsp-client.js) onto Monaco: markers from
// pushed diagnostics, plus hover, definition, references, document highlight,
// semantic tokens, and inlay hints providers.

const DOCUMENT_URI = "file:///playground.wado";
const DEBOUNCE_MS = 200;

const toMonacoPosition = (pos) => ({ lineNumber: pos.line + 1, column: pos.character + 1 });
const fromMonacoPosition = (pos) => ({ line: pos.lineNumber - 1, character: pos.column - 1 });
const toMonacoRange = (range) => ({
  startLineNumber: range.start.line + 1,
  startColumn: range.start.character + 1,
  endLineNumber: range.end.line + 1,
  endColumn: range.end.character + 1,
});

const MARKER_SEVERITY = { 1: 8, 2: 4, 3: 2, 4: 1 }; // LSP severity → monaco.MarkerSeverity

/** Start the language server under `runtimeBase` and initialize it. */
export async function startWadoLsp(runtimeBase) {
  const { WadoLsp } = await import(new URL("lsp-client.js", runtimeBase));
  const lsp = new WadoLsp(new URL("lsp-worker.js", runtimeBase));
  const init = await lsp.initialize();
  return { lsp, legend: init.capabilities.semanticTokensProvider?.legend };
}

/** Start the language server and serve `editor` from it. */
export async function attachWadoLsp(monaco, editor, runtimeBase) {
  return bindWadoLsp(monaco, editor, await startWadoLsp(runtimeBase));
}

/**
 * The first answer to one kind of request: `settled` resolves once the first
 * request `track` starts has answered or failed, a request that throws as it
 * starts included.
 */
function firstAnswer() {
  let done = null;
  const settled = new Promise((resolve) => (done = resolve));
  return { settled, track: (start) => new Promise((resolve) => resolve(start())).finally(done) };
}

/**
 * Serve `editor`'s one document from a server `startWadoLsp` started. Returns
 * a promise that resolves once Monaco has the server's first answer for the
 * document's semantic tokens and inlay hints, whether it served them or failed.
 */
export function bindWadoLsp(monaco, editor, { lsp, legend }) {
  const model = editor.getModel();
  const firstTokens = firstAnswer();
  const firstHints = firstAnswer();
  const served = Promise.all([legend && firstTokens.settled, firstHints.settled]);

  lsp.onNotification("textDocument/publishDiagnostics", ({ uri, diagnostics }) => {
    if (uri !== DOCUMENT_URI) return;
    monaco.editor.setModelMarkers(
      model,
      "wado-lsp",
      diagnostics.map((d) => ({
        ...toMonacoRange(d.range),
        message: d.message,
        severity: MARKER_SEVERITY[d.severity ?? 1] ?? 8,
        source: d.source,
        code: d.code,
        tags: d.tags,
      })),
    );
  });

  lsp.didOpen(DOCUMENT_URI, model.getValue());

  let pending = null;
  model.onDidChangeContent(() => {
    clearTimeout(pending);
    pending = setTimeout(() => lsp.didChange(DOCUMENT_URI, model.getValue()), DEBOUNCE_MS);
  });

  const positionParams = (position) => ({
    textDocument: { uri: DOCUMENT_URI },
    position: fromMonacoPosition(position),
  });

  const localLocations = (result) => {
    const locations = Array.isArray(result) ? result : result ? [result] : [];
    return locations
      .filter((loc) => loc.uri === DOCUMENT_URI)
      .map((loc) => ({ uri: model.uri, range: toMonacoRange(loc.range) }));
  };

  const LANG = "wado";
  monaco.languages.registerHoverProvider(LANG, {
    provideHover: async (_m, position) => {
      const h = await lsp.request("textDocument/hover", positionParams(position));
      if (!h) return null;
      return {
        contents: [{ value: h.contents.value ?? String(h.contents) }],
        range: h.range && toMonacoRange(h.range),
      };
    },
  });

  monaco.languages.registerDefinitionProvider(LANG, {
    provideDefinition: async (_m, position) =>
      localLocations(await lsp.request("textDocument/definition", positionParams(position))),
  });

  monaco.languages.registerReferenceProvider(LANG, {
    provideReferences: async (_m, position) =>
      localLocations(
        await lsp.request("textDocument/references", {
          ...positionParams(position),
          context: { includeDeclaration: true },
        }),
      ),
  });

  monaco.languages.registerDocumentHighlightProvider(LANG, {
    provideDocumentHighlights: async (_m, position) => {
      const highlights = await lsp.request("textDocument/documentHighlight", positionParams(position));
      return (highlights ?? []).map((h) => ({ range: toMonacoRange(h.range), kind: h.kind }));
    },
  });

  if (legend) {
    monaco.languages.registerDocumentSemanticTokensProvider(LANG, {
      getLegend: () => legend,
      provideDocumentSemanticTokens: async () => {
        const tokens = await firstTokens.track(() =>
          lsp.request("textDocument/semanticTokens/full", { textDocument: { uri: DOCUMENT_URI } }),
        );
        return { data: new Uint32Array(tokens?.data ?? []), resultId: null };
      },
      releaseDocumentSemanticTokens: () => {},
    });
  }

  monaco.languages.registerInlayHintsProvider(LANG, {
    provideInlayHints: async (_m, range) => {
      const hints = await firstHints.track(() =>
        lsp.request("textDocument/inlayHint", {
          textDocument: { uri: DOCUMENT_URI },
          range: {
            start: fromMonacoPosition(range.getStartPosition()),
            end: fromMonacoPosition(range.getEndPosition()),
          },
        }),
      );
      return {
        hints: (hints ?? []).map((h) => ({
          position: toMonacoPosition(h.position),
          // Padding is what spaces a hint; the label's own edge spaces would
          // double it inside the hint's background.
          label: (typeof h.label === "string" ? h.label : h.label.map((p) => p.value).join("")).trim(),
          kind: h.kind,
          paddingLeft: h.paddingLeft,
          paddingRight: h.paddingRight,
        })),
        dispose: () => {},
      };
    },
  });

  return served;
}
