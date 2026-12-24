import { lacksJspi, modelPage } from "/assets/model-page.js";

const questionBox = document.getElementById("prompt");
const output = document.getElementById("output");

const lacksGpu = async () => !(await navigator.gpu?.requestAdapter());

modelPage({
  worker: new Worker(new URL("./worker.js", import.meta.url), { type: "module" }),
  loading: "Loading the weights onto the GPU…",
  ready: () => "Ask away.",
  request() {
    const question = questionBox.value.trim();
    if (!question) {
      questionBox.focus();
      return null;
    }
    output.textContent = "";
    return { question };
  },
  show({ text, tokens, first, ms }) {
    output.textContent = text;
    output.scrollTop = output.scrollHeight; // framed, the answer scrolls in its box
    const rate = tokens > 1 ? ` · then ${(((tokens - 1) * 1000) / ms).toFixed(1)} tokens/s` : "";
    return `${tokens} token${tokens === 1 ? "" : "s"} · the first took ${(first / 1000).toFixed(2)} s${rate}`;
  },
  missing: lacksJspi ? Promise.resolve(true) : lacksGpu(),
});
