// Worker holding the model: loads the weights of the ONNX file the component
// was built from into it, and picks tokens one at a time, so the page stays
// responsive through all of it.
//
// Inbound: `{type:"load"}`, `{type:"generate", prompt, steps}`, `{type:"stop"}`.
// Outbound: `{type:"progress", stage, done?, total?}`, `{type:"ready",
// positions}`, `{type:"text", text, tokens, ms}`, `{type:"done"}`,
// `{type:"error", op, text}`, where `op` is the inbound type that failed.

import { download, instantiate, serve, stopped } from "/assets/model-worker.js";

let api = null;

serve({
  async load() {
    // The component transpiles while the model downloads.
    const [component, onnx] = await Promise.all([instantiate("gpt2web"), download()]);
    postMessage({ type: "progress", stage: "load" });
    component.load(onnx);
    api = component;
    postMessage({ type: "ready", positions: api.positions() });
  },

  async generate({ prompt, steps }) {
    const ids = Array.from(api.encode(prompt));
    if (ids.length === 0) throw new Error("the prompt encodes to no token");
    // The model reads at most `positions` tokens, and never the last one it picks.
    const room = api.positions() - ids.length + 1;
    if (room < 1) throw new Error(`the prompt is ${ids.length} tokens, and must be at most ${api.positions()}`);
    for (let i = 0; i < Math.min(steps, room); i++) {
      const t0 = performance.now();
      ids.push(api.nextToken(ids));
      postMessage({ type: "text", text: api.decode(ids), tokens: i + 1, ms: performance.now() - t0 });
      if (await stopped()) break;
    }
    postMessage({ type: "done" });
  },
});
