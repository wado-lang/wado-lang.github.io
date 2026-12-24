// Worker holding the model: loads its weights onto the GPU, and streams an
// answer a few tokens at a time, so the page stays responsive through all of it.
//
// Inbound: `{type:"load"}`, `{type:"generate", question}`, `{type:"stop"}`.
// Outbound: `{type:"progress", stage, done?, total?}`, `{type:"ready"}`,
// `{type:"text", text, tokens, first, ms}`, `{type:"done"}`, `{type:"error",
// op, text}`, where `op` is the inbound type that failed. `first` is how long
// the first token took, and `ms` how long the ones after it took together.

import { download, instantiate, serve, stopped } from "/assets/model-worker.js";

let api = null;

serve({
  async load() {
    // The component transpiles while the model downloads.
    const [component, weights] = await Promise.all([instantiate("gemma3web"), download()]);
    postMessage({ type: "progress", stage: "load" });
    await component.load(weights);
    api = component;
    postMessage({ type: "ready" });
  },

  async generate({ question }) {
    const start = performance.now();
    let answer = await api.ask(question);
    const firstAt = performance.now();
    const report = () =>
      postMessage({
        type: "text",
        text: answer.text,
        tokens: answer.tokens,
        first: firstAt - start,
        ms: performance.now() - firstAt,
      });
    report();
    while (!answer.done && !(await stopped())) {
      answer = await api.more();
      report();
    }
    postMessage({ type: "done" });
  },
});
