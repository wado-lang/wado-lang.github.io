import { lacksJspi, modelPage } from "/assets/model-page.js";

const promptBox = document.getElementById("prompt");
const stepsBox = document.getElementById("steps");
const output = document.getElementById("output");
let prompt = "";

modelPage({
  worker: new Worker(new URL("./worker.js", import.meta.url), { type: "module" }),
  loading: "Loading the weights into the Wasm component…",
  ready: ({ positions }) => `The model reads up to ${positions} tokens.`,
  valid: () => promptBox.value !== "" && stepsBox.validity.valid,
  request() {
    prompt = promptBox.value;
    output.textContent = prompt;
    return { prompt, steps: Number(stepsBox.value) };
  },
  show({ text, tokens, ms }) {
    const promptPart = document.createElement("span");
    promptPart.className = "prompt";
    promptPart.textContent = text.startsWith(prompt) ? prompt : "";
    output.replaceChildren(promptPart, text.slice(promptPart.textContent.length));
    return `${tokens} token${tokens === 1 ? "" : "s"} · the last took ${(ms / 1000).toFixed(1)} s`;
  },
  missing: Promise.resolve(lacksJspi),
});
