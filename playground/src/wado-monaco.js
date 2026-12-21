// Monaco set up for Wado, shared by the playground page and the landing page's
// live snippet: the language, its theme, and Monaco's editor worker, which
// esbuild emits next to the bundle that imports this module.

import * as monaco from "monaco-editor";
import { wadoLanguage, wadoLanguageConfiguration, wadoPaperTheme } from "./wado-monarch.js";

export { monaco };

self.MonacoEnvironment = {
  getWorker: () => new Worker(new URL("./editor.worker.js", import.meta.url), { type: "module" }),
};

monaco.languages.register({ id: "wado", extensions: [".wado"] });
monaco.languages.setMonarchTokensProvider("wado", wadoLanguage);
monaco.languages.setLanguageConfiguration("wado", wadoLanguageConfiguration);
monaco.editor.defineTheme("wado-paper", wadoPaperTheme);

/** A Wado editor in `container`, holding `value`; `options` adds to or overrides the defaults. */
export function createWadoEditor(container, value, options = {}) {
  return monaco.editor.create(container, {
    value,
    language: "wado",
    theme: "wado-paper",
    fontFamily: '"JetBrains Mono", "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace',
    fontSize: 14,
    minimap: { enabled: false },
    automaticLayout: true,
    scrollBeyondLastLine: false,
    "semanticHighlighting.enabled": true,
    ...options,
  });
}

/** Whether this browser has JSPI, which the compiler and the language server need. */
export const jspiSupported = typeof WebAssembly.Suspending === "function";
