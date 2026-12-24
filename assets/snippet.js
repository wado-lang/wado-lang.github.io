// The snippets Sheaf bakes into the landing page and the posts: hover tips, the
// lines outside a program's window, and Run, which makes a snippet live.

// A baked snippet's hover tip: shown under the name the pointer or focus is on.
let shown = null;
function hide() {
  if (shown) shown.hidden = true;
  shown = null;
}
function show(name) {
  const tip = document.getElementById(name.dataset.tip);
  if (!tip) return;
  hide();
  const at = name.getBoundingClientRect();
  const origin = name.closest(".lsp-snippet").getBoundingClientRect();
  tip.hidden = false;
  tip.style.left = `${at.left - origin.left}px`;
  tip.style.top = `${at.bottom - origin.top + 4}px`;
  shown = tip;
}
for (const name of document.querySelectorAll(".lsp-hover")) {
  name.addEventListener("mouseenter", () => show(name));
  name.addEventListener("focus", () => show(name));
  name.addEventListener("mouseleave", hide);
  name.addEventListener("blur", hide);
}

// `whole` on the snippet says that all of its program shows. The live editor
// reads it on the same click, after this.
for (const button of document.querySelectorAll(".lsp-snippet .all-btn")) {
  button.addEventListener("click", () => {
    const whole = button.closest(".lsp-snippet").classList.toggle("whole");
    button.textContent = whole ? "Show less" : "Show all";
    button.setAttribute("aria-expanded", String(whole));
  });
}

// Run loads the playground's toolchain, which runs the snippet and turns it
// into an editor on the real language server. Until then the page loads none
// of it.
for (const snippet of document.querySelectorAll(".lsp-snippet")) {
  const runButton = snippet.querySelector(".run-btn");
  const stopButton = snippet.querySelector(".stop-btn");
  const statusEl = snippet.querySelector(".lsp-status");
  const outputEl = snippet.querySelector(".lsp-output");
  let loading = false;
  // As the bundle's `setStatus` does: `kind` is "err", "progress" or "".
  function setStatus(text, kind) {
    statusEl.textContent = text;
    statusEl.classList.toggle("err", kind === "err");
    statusEl.classList.toggle("progress", kind === "progress");
  }
  // Tell the analytics how a Run ended, if the reader accepted them: there is
  // no `gtag` otherwise.
  function report(result, details) {
    window.gtag?.("event", "run_snippet", { snippet: snippet.id, result, ...details });
  }
  runButton.addEventListener("click", async () => {
    if (loading) return;
    if (typeof WebAssembly.Suspending !== "function") {
      report("unsupported");
      setStatus("Running needs a JSPI-capable browser — Chrome or Chromium 137+.", "err");
      return;
    }
    loading = true;
    runButton.disabled = true;
    setStatus("loading the compiler…", "progress");
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = "/playground/landing.css";
    document.head.append(css);
    try {
      const { goLive } = await import("/playground/landing.js");
      await goLive(snippet, { runButton, stopButton, statusEl, outputEl, report });
    } catch (err) {
      console.error(err);
      report("load_failed");
      setStatus("could not load the compiler", "err");
      runButton.disabled = false;
      loading = false;
    }
  });
}
