// Worker holding the model: loads the weights of the ONNX file the component
// was built from into it, and picks tokens one at a time, so the page stays
// responsive through all of it. `/assets/model-worker.js` lists the messages.
// Here `ready` carries `positions`, `generate` carries `prompt` and `steps`, and
// `text` is `{text, tokens, ms}`.

import { serve, stopped } from "/assets/model-worker.js";

let api = null;

serve("gpt2web", {
  load(component, onnx) {
    component.load(onnx);
    api = component;
    return { positions: api.positions() };
  },

  async generate({ prompt, steps }) {
    const ids = Array.from(api.encode(prompt));
    // The model reads at most `positions` tokens, and never the last one it picks.
    const room = api.positions() - ids.length + 1;
    if (room < 1) throw new Error(`the prompt is ${ids.length} tokens, and must be at most ${api.positions()}`);
    for (let i = 0; i < Math.min(steps, room); i++) {
      const t0 = performance.now();
      ids.push(api.nextToken(ids));
      postMessage({ type: "text", text: api.decode(ids), tokens: i + 1, ms: performance.now() - t0 });
      if (await stopped()) break;
    }
  },
});
