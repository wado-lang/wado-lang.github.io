// Worker holding the model: loads its weights onto the GPU, and streams an
// answer a few tokens at a time, so the page stays responsive through all of it.
// `/assets/model-worker.js` lists the messages. Here `generate` carries
// `question`, and `text` is `{text, tokens, first, ms}`: `first` is how long the
// first token took, and `ms` how long the ones after it took together.

import { serve, stopped } from "/assets/model-worker.js";

let api = null;

serve("gemma3web", {
  async load(component, weights) {
    await component.load(weights);
    api = component;
    return {};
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
  },
});
