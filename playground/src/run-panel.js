// Runs an editor's program in the runtime's runner worker and shows what it
// printed: the Run and Stop buttons, a status line, and an output pane whose
// spans are classed `out`, `err` or `dim`. The playground page and the landing
// page's live snippet each wire their own elements to it.

/** The runtime's `runInWorker`, from the runtime under `runtime`. */
export async function loadRunner(runtime) {
  const { runInWorker } = await import(new URL("runner.js", runtime).href);
  return runInWorker;
}

/**
 * Wire `runButton`, `stopButton`, `statusEl` and `outputEl` to run the program
 * `source()` returns with `runInWorker` (from `loadRunner`). Returns `run`, and
 * `setStatus` for the page's own messages. `onRun` gets each run once it ends:
 * the `source` it ran, its `result` ("ok", "error" or "stopped"), and its `ms`.
 */
export function wireRunPanel({ source, runInWorker, runButton, stopButton, statusEl, outputEl, onRun = () => {} }) {
  // `kind` is "err", "progress" (a line nobody reads word for word, which a
  // page may cut short), or "" for a message to read.
  function setStatus(text, kind = "") {
    statusEl.textContent = text;
    statusEl.classList.toggle("err", kind === "err");
    statusEl.classList.toggle("progress", kind === "progress");
  }

  // What the pane shows until the run prints: the last run's output, so a
  // rerun does not empty the pane and refill it.
  let stale = false;

  function appendOutput(text, kind) {
    if (stale) {
      outputEl.textContent = "";
      stale = false;
    }
    const span = document.createElement("span");
    span.className = kind;
    span.textContent = text;
    outputEl.appendChild(span);
    outputEl.scrollTop = outputEl.scrollHeight;
  }

  function onEvent(e) {
    if (e.type === "stage") setStatus(`${e.stage}…`, "progress");
    // Fine-grained compiler phase (parse, monomorphize, codegen, …): refine the
    // "compiling…" status so a slow (mobile) compile visibly stays alive.
    else if (e.type === "phase") setStatus(`compiling · ${e.name}`, "progress");
    else if (e.type === "output") appendOutput(e.text, e.stream === "stdout" ? "out" : "err");
  }

  let job = null;

  async function run() {
    if (job) return;
    stale = true;
    runButton.disabled = true;
    stopButton.disabled = false;
    setStatus("starting…", "progress");
    const t0 = performance.now();
    const elapsed = () => Math.round(performance.now() - t0);
    const program = source();
    // O1, as `wado run` compiles: the reader waits for the compile, so O2's
    // longer optimizer costs more than its faster code saves.
    job = runInWorker({ source: program, optLevel: "O1", stdin: "", args: [], files: {}, onEvent });
    let result;
    try {
      const { exitCode } = await job.result;
      const ms = elapsed();
      result = exitCode === 0 ? "ok" : "error";
      setStatus(exitCode === 0 ? `done in ${ms} ms` : `exited with ${exitCode} in ${ms} ms`);
      if (stale) appendOutput("(no output)\n", "dim");
    } catch (err) {
      if (err.message === "cancelled") {
        result = "stopped";
        setStatus("stopped");
      } else {
        result = "error";
        appendOutput(`${err.message}\n`, "err");
        setStatus("error", "err");
      }
    } finally {
      job = null;
      runButton.disabled = false;
      stopButton.disabled = true;
    }
    onRun({ source: program, result, ms: elapsed() });
  }

  function stop() {
    if (!job) return;
    appendOutput("program stopped\n", "err");
    job.cancel();
  }

  runButton.addEventListener("click", run);
  stopButton.addEventListener("click", stop);
  return { run, setStatus };
}
