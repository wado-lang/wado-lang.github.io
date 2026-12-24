// What the model pages (/gpt2/, /gemma3/) share: nothing loads until the reader
// asks for the model, and then the page's `worker.js` does the downloading,
// loading and generating off the main thread while this file reports it.

const $ = (id) => document.getElementById(id);
const loadButton = $("load");
const progress = $("progress");
const loadStatus = $("load-status");
const generateButton = $("generate");
const stopButton = $("stop");
const genStatus = $("gen-status");

const MB = 1e6;

function setStatus(el, text, isError = false) {
  el.textContent = text;
  el.classList.toggle("err", isError);
}

/**
 * Runs the page over `worker`.
 * - `loading`: the status while the weights load.
 * - `ready(msg)`: what the status says of the loaded model, after the time.
 * - `request()`: the `generate` message's fields, or null to send none.
 * - `show(msg)`: puts a `text` message on the page, and returns the status.
 * - `missing`: a promise of whether the browser lacks what the page needs.
 */
export function modelPage({ worker, loading, ready, request, show, missing }) {
  let downloadStart = 0;
  const idle = () => {
    generateButton.disabled = false;
    stopButton.disabled = true;
  };

  worker.onmessage = ({ data: msg }) => {
    switch (msg.type) {
      case "progress":
        if (msg.stage === "download") {
          const seconds = (performance.now() - downloadStart) / 1000;
          progress.value = msg.done / msg.total;
          setStatus(
            loadStatus,
            `Downloading ${(msg.done / MB).toFixed(0)} / ${(msg.total / MB).toFixed(0)} MB` +
              ` (${(msg.done / MB / seconds).toFixed(1)} MB/s)`,
          );
        } else {
          progress.removeAttribute("value");
          setStatus(loadStatus, msg.stage === "verify" ? "Checking the download's SHA-256…" : loading);
        }
        break;
      case "ready":
        progress.hidden = true;
        setStatus(loadStatus, `Ready in ${((performance.now() - downloadStart) / 1000).toFixed(0)} s. ${ready(msg)}`);
        generateButton.disabled = false;
        break;
      case "text":
        setStatus(genStatus, show(msg));
        break;
      case "done":
        idle();
        break;
      case "error":
        if (msg.op === "load") {
          progress.hidden = true;
          setStatus(loadStatus, msg.text, true);
          loadButton.disabled = false;
        } else {
          setStatus(genStatus, msg.text, true);
          idle();
        }
        break;
    }
  };

  // The size only labels the button. Without it the label stays as the page has
  // it, and pressing the button reports the failure from the worker's own fetch.
  fetch("./model.json")
    .then((res) => {
      if (!res.ok) throw new Error(`./model.json: HTTP ${res.status}`);
      return res.json();
    })
    .then(({ bytes }) => (loadButton.textContent = `Download the model (${Math.round(bytes / MB)} MB)`))
    .catch((err) => console.error(err));

  loadButton.addEventListener("click", () => {
    loadButton.disabled = true;
    progress.hidden = false;
    progress.value = 0;
    downloadStart = performance.now();
    setStatus(loadStatus, "Starting the download…");
    worker.postMessage({ type: "load" });
  });

  generateButton.addEventListener("click", () => {
    const fields = request();
    if (!fields) return;
    generateButton.disabled = true;
    stopButton.disabled = false;
    setStatus(genStatus, "Picking the first token…");
    worker.postMessage({ type: "generate", ...fields });
  });

  stopButton.addEventListener("click", () => {
    stopButton.disabled = true;
    setStatus(genStatus, "Stopping…");
    worker.postMessage({ type: "stop" });
  });

  missing.then((lacks) => {
    if (!lacks) return;
    $("banner").hidden = false;
    loadButton.disabled = true;
  });
}

export const lacksJspi = typeof WebAssembly.Suspending !== "function";
