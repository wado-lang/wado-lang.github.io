// What the model pages (/gpt2/, /gemma3/) share: nothing loads until the reader
// asks for the model, and then the page's `worker.js` does the downloading,
// loading and generating off the main thread while this file reports it. A button
// can be pressed only while pressing it does something.

const $ = (id) => document.getElementById(id);
const loadButton = $("load");
const deleteButton = $("delete");
const progress = $("progress");
const loadStatus = $("load-status");
const generateButton = $("generate");
const stopButton = $("stop");
const genStatus = $("gen-status");

/** How many seconds without data are worth telling the reader about. */
const QUIET = 3;

const mb = (bytes) => (bytes / 1e6).toFixed(0);

/** Shows `text`, whole but for `progress`, which stays on one line. */
const setStatus = (el, text) => showAs(el, "status", text);
const setError = (el, text) => showAs(el, "status err", text);
const setProgress = (el, text) => showAs(el, "status progress", text);

function showAs(el, className, text) {
  el.textContent = text;
  el.className = className;
}

function duration(seconds) {
  if (seconds < 60) return `${Math.ceil(seconds)} s`;
  if (seconds < 3600) return `${Math.ceil(seconds / 60)} min`;
  return `${(seconds / 3600).toFixed(1)} h`;
}

/** What is wrong with the connection, or null. */
function trouble({ retry, quiet }) {
  if (retry) return `${navigator.onLine ? "reconnecting" : "offline, retry"} in ${retry} s`;
  if (quiet >= QUIET) return `no data for ${quiet} s`;
  return null;
}

function speed({ done, total, rate }) {
  if (!rate) return "connecting";
  return `${(rate / 1e6).toFixed(1)} MB/s · ${duration((total - done) / rate)} left`;
}

const withTrouble = (text, msg) => [text, trouble(msg)].filter(Boolean).join(" · ");

/**
 * Runs the page over `worker`.
 * - `loading`: the status while the weights load.
 * - `ready(msg)`: what the status says of the loaded model, after the time.
 * - `valid()`: whether what the reader wrote can be sent.
 * - `request()`: the `generate` message's fields.
 * - `show(msg)`: puts a `text` message on the page, and returns the status.
 * - `missing`: a promise of whether the browser lacks what the page needs.
 */
export function modelPage({ worker, loading, ready, valid, request, show, missing }) {
  /** `off` until the worker answers and once it cannot, then one of `idle`,
   * `downloading`, `pausing`, `loading` and `ready`. */
  let phase = "off";
  let busy = false;
  let stopping = false;
  let deleting = false;
  let done = 0;
  let total = 0;
  let stored = 0;
  let pressedAt = 0;

  /** For each stage of a load, the phase it is in and its status. */
  const stages = {
    inspect: ["off", (msg) => withTrouble("Looking for a saved copy", msg)],
    download: [
      "downloading",
      (msg) => `Downloading ${mb(msg.done)} / ${mb(msg.total)} MB · ${trouble(msg) ?? speed(msg)}`,
    ],
    verify: ["loading", () => "Checking the download's SHA-256"],
    program: [
      "loading",
      (msg) => withTrouble(`Fetching the program · ${(msg.received / 1e6).toFixed(1)} MB`, msg),
    ],
    transpile: ["loading", () => "Preparing the program"],
    load: ["loading", () => loading],
  };

  const loadLabel = () => {
    if (phase === "downloading") return "Pause";
    if (phase === "pausing") return "Pausing";
    if (phase === "loading") return "Loading the model";
    if (!total) return "Download the model";
    if (done === total) return "Load the model";
    return done ? `Resume the download (${mb(total - done)} MB left)` : `Download the model (${mb(total)} MB)`;
  };

  const render = () => {
    loadButton.textContent = loadLabel();
    loadButton.disabled = deleting || !["idle", "downloading"].includes(phase);
    loadButton.hidden = phase === "ready";
    deleteButton.textContent = `Delete the saved copy (${mb(stored)} MB)`;
    deleteButton.hidden = !stored || !["idle", "ready"].includes(phase);
    deleteButton.disabled = busy || deleting;
    progress.hidden = !["downloading", "pausing", "loading"].includes(phase);
    generateButton.disabled = phase !== "ready" || busy || !valid();
    stopButton.disabled = !busy || stopping;
  };

  const idleStatus = () => {
    if (!done) return "";
    const where = stored ? "saved in your browser" : "kept until you leave the page";
    if (done === total) return `The model is ${where}.`;
    return `${mb(done)} of ${mb(total)} MB have arrived, and are ${where}.`;
  };

  const handlers = {
    idle(msg) {
      ({ done, total, stored } = msg);
      phase = "idle";
      deleting = false;
      if (msg.error) setError(loadStatus, msg.error);
      else setStatus(loadStatus, idleStatus());
    },
    progress(msg) {
      const [stagePhase, status] = stages[msg.stage];
      // A pause that came too late stops nothing.
      if (phase !== "pausing" || stagePhase === "loading") phase = stagePhase;
      if (msg.stage === "download") progress.value = msg.done / msg.total;
      else progress.removeAttribute("value");
      setProgress(loadStatus, status(msg));
    },
    ready(msg) {
      phase = "ready";
      stored = msg.stored;
      const seconds = ((performance.now() - pressedAt) / 1000).toFixed(0);
      const unsaved = stored ? "" : " Your browser did not save it, so the next visit downloads it again.";
      setStatus(loadStatus, `Ready in ${seconds} s. ${ready(msg)}${unsaved}`);
    },
    stored(msg) {
      stored = msg.stored;
      deleting = false;
      if (msg.error) setError(loadStatus, msg.error);
      else setStatus(loadStatus, "Deleted. The model works until you leave the page.");
    },
    text(msg) {
      setProgress(genStatus, show(msg));
    },
    done(msg) {
      busy = false;
      if (msg.error) setError(genStatus, msg.error);
      else setStatus(genStatus, genStatus.textContent);
    },
    failed(msg) {
      phase = "off";
      busy = false;
      setError(loadStatus, `${msg.error}. Reload the page to try again.`);
    },
  };

  const handle = (msg) => {
    handlers[msg.type](msg);
    render();
  };
  worker.onmessage = ({ data }) => handle(data);
  worker.onerror = () => handle({ type: "failed", error: "The page did not load whole" });

  loadButton.addEventListener("click", () => {
    if (phase === "downloading") {
      phase = "pausing";
      worker.postMessage({ type: "pause" });
    } else {
      phase = "downloading";
      pressedAt = performance.now();
      progress.value = done / total;
      worker.postMessage({ type: "load" });
    }
    render();
  });

  deleteButton.addEventListener("click", () => {
    deleting = true;
    worker.postMessage({ type: "delete" });
    render();
  });

  generateButton.addEventListener("click", () => {
    busy = true;
    stopping = false;
    setProgress(genStatus, "Picking the first token…");
    worker.postMessage({ type: "generate", ...request() });
    render();
  });

  stopButton.addEventListener("click", () => {
    stopping = true;
    setProgress(genStatus, "Stopping…");
    worker.postMessage({ type: "stop" });
    render();
  });

  document.addEventListener("input", render);
  render();

  missing.then((lacks) => {
    if (lacks) $("banner").hidden = false;
    else worker.postMessage({ type: "inspect" });
  });
}

export const lacksJspi = typeof WebAssembly.Suspending !== "function";
