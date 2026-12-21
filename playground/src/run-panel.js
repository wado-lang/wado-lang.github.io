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
 * Wire `runButton`, `stopButton`, `statusEl` and `outputEl` to run
 * `editor`'s source with `runInWorker` (from `loadRunner`). Returns `run`, and
 * `setStatus` for the page's own messages.
 */
export function wireRunPanel({ editor, runInWorker, runButton, stopButton, statusEl, outputEl }) {
  function setStatus(text, kind = "") {
    statusEl.textContent = text;
    statusEl.classList.toggle("err", kind === "err");
  }

  function appendOutput(text, kind) {
    const span = document.createElement("span");
    span.className = kind;
    span.textContent = text;
    outputEl.appendChild(span);
    outputEl.scrollTop = outputEl.scrollHeight;
  }

  function onEvent(e) {
    if (e.type === "stage") setStatus(`${e.stage}…`);
    // Fine-grained compiler phase (parse, monomorphize, codegen, …): refine the
    // "compiling…" status so a slow (mobile) compile visibly stays alive.
    else if (e.type === "phase") setStatus(`compiling · ${e.name}`);
    else if (e.type === "output") appendOutput(e.text, e.stream === "stdout" ? "out" : "err");
  }

  let job = null;

  async function run() {
    if (job) return;
    outputEl.textContent = "";
    runButton.disabled = true;
    stopButton.disabled = false;
    setStatus("starting…");
    const t0 = performance.now();
    job = runInWorker({ source: editor.getValue(), stdin: "", args: [], files: {}, onEvent });
    try {
      const { exitCode } = await job.result;
      const ms = Math.round(performance.now() - t0);
      setStatus(exitCode === 0 ? `done in ${ms} ms` : `exited with ${exitCode} in ${ms} ms`);
      if (!outputEl.textContent) appendOutput("(no output)\n", "dim");
    } catch (err) {
      if (err.message === "cancelled") setStatus("stopped");
      else {
        appendOutput(`${err.message}\n`, "err");
        setStatus("error", "err");
      }
    } finally {
      job = null;
      runButton.disabled = false;
      stopButton.disabled = true;
    }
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
