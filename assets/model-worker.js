// What the workers of the model pages (/gpt2/, /gemma3/) share: the component,
// its weights, and the requests every page makes.
//
// Inbound: `{type:"inspect"}`, `{type:"load"}`, `{type:"pause"}`,
// `{type:"delete"}`, `{type:"generate", ...}`, `{type:"stop"}`.
// Outbound:
// - `{type:"idle", done, total, stored, error?}`: `load` may be asked for. Of
//   `total` bytes, `done` need no download and `stored` are saved.
// - `{type:"progress", stage, ...}`, where `stage` is `inspect`, `download`,
//   `verify`, `program`, `transpile` or `load`. The ones that wait for the network
//   carry a `Meter`'s state, `download` also `done` and `total`, and `program`
//   also `received`.
// - `{type:"ready", stored, ...}` with what the page's `load` returns.
// - `{type:"stored", stored, error?}`: `delete` was asked for a loaded model.
// - `{type:"text", ...}` and `{type:"done", error?}` from `generate`.
// - `{type:"failed", error}`: nothing more can be asked for.

import { Dropped, fetchWhole, keepTrying, Meter, Weights } from "./model-download.js";

/** Why a load stopped when the reader asked it to. */
const PAUSED = new Error("paused");

/** The signal of what nothing stops. */
const UNSTOPPED = new AbortController().signal;

const REPORT_EVERY = 250;
const beside = (file) => new URL(`./${file}`, self.location);

let weights = null;
let program = null;
let loading = null;
let loaded = false;
let stopRequested = false;

const textOf = (err) => String(err?.payload ?? err?.message ?? err);

async function reporting(state, work) {
  const report = () => postMessage({ type: "progress", ...state() });
  report();
  const timer = setInterval(report, REPORT_EVERY);
  try {
    return await work(report);
  } finally {
    clearInterval(timer);
  }
}

async function inspect(name) {
  const meter = new Meter();
  await reporting(
    () => ({ stage: "inspect", ...meter.state() }),
    async () => {
      const json = await fetchWhole(beside("model.json"), meter, UNSTOPPED);
      weights = await Weights.open(name, JSON.parse(new TextDecoder().decode(json)));
    },
  );
}

async function postIdle(fields = {}) {
  const [done, stored] = [await weights.arrived(), await weights.stored()];
  postMessage({ type: "idle", done, total: weights.total, stored, ...fields });
}

/** The download of the component and of the runtime that transpiles it. A pause
 * leaves it running: it is small, and the runtime keeps a failed part of itself
 * for good. */
const programMeter = new Meter();
let programDownloads = 0;

async function downloading(work) {
  programDownloads++;
  try {
    return await work;
  } finally {
    programDownloads--;
  }
}

const fetchProgramFile = (url) => downloading(fetchWhole(url, programMeter, UNSTOPPED));

// The runtime fetches its own Wasm, once, and neither notices a silent
// connection nor tries again.
self.fetch = async (url) =>
  new Response(await fetchProgramFile(url), { headers: { "content-type": "application/wasm" } });

/** Imports `url` once it and what it imports are in the browser's cache, since
 * `import()` waits for a silent connection without end. */
async function importModule(url) {
  const seen = new Set();
  const warm = async (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const source = new TextDecoder().decode(await fetchProgramFile(file));
    const imported = source.matchAll(/^(?:import\b.*|\}) from ["']([^"']+)["']/gm);
    await Promise.all(Array.from(imported, ([, path]) => warm(new URL(path, file).href)));
  };
  return downloading(
    keepTrying(
      async () => {
        seen.clear();
        await warm(url);
        try {
          return await import(url);
        } catch (err) {
          if (err instanceof TypeError && /fetch|network/i.test(err.message)) throw new Dropped(err.message);
          throw err;
        }
      },
      programMeter,
      UNSTOPPED,
    ),
  );
}

/** The interface of the library `<name>.wasm`, beside the worker. A library
 * exports one, named after its package. */
async function instantiate(name) {
  const [wasm, { transpileToModule }] = await Promise.all([
    fetchProgramFile(beside(`${name}.wasm`)),
    importModule(new URL("/playground/runtime/playground.js", self.location).href),
  ]);
  const moduleUrl = await transpileToModule(wasm, name);
  try {
    return (await importModule(moduleUrl))[name];
  } finally {
    URL.revokeObjectURL(moduleUrl);
  }
}

/** The component and its weights, downloaded side by side. */
async function fetchModel(name, abort) {
  const meter = new Meter();
  let weightsStage = "download";
  let done = await weights.arrived();
  const state = () => {
    if (weightsStage === "download") return { stage: "download", done, total: weights.total, ...meter.state() };
    if (weightsStage) return { stage: weightsStage };
    if (!programDownloads) return { stage: "transpile" };
    return { stage: "program", received: programMeter.received, ...programMeter.state() };
  };
  return reporting(state, async (report) => {
    program ??= instantiate(name).catch((err) => {
      program = null;
      throw err;
    });
    const reading = weights.read(
      {
        arriving: (bytes) => (done = bytes),
        checking: () => {
          weightsStage = "verify";
          report();
        },
      },
      meter,
      abort.signal,
    );
    const read = reading.then((bytes) => {
      weightsStage = null;
      report();
      return bytes;
    });
    try {
      return await Promise.all([program, read]);
    } catch (err) {
      // The download lets go of its file before another may start.
      abort.abort(err);
      await Promise.allSettled([read]);
      throw err;
    }
  });
}

/** Whether a `stop` came since the last `generate`. A zero-delay timeout hands
 * the event loop a turn, so one queued during a token lands before the next. */
export async function stopped() {
  await new Promise((resolve) => setTimeout(resolve, 0));
  return stopRequested;
}

/** Answers the page for the component `name`. `load(component, weights)`
 * returns what `ready` tells the page, and `generate(request)` posts `text`. */
export function serve(name, { load, generate }) {
  const requests = {
    async inspect() {
      await inspect(name);
      await postIdle();
    },

    async load() {
      const abort = new AbortController();
      loading = abort;
      try {
        const [component, bytes] = await fetchModel(name, abort);
        postMessage({ type: "progress", stage: "load" });
        let fields;
        try {
          fields = await load(component, bytes);
        } catch (err) {
          // A component that trapped cannot be called again.
          program = null;
          throw err;
        }
        weights.release();
        loaded = true;
        postMessage({ type: "ready", stored: await weights.stored(), ...fields });
      } catch (err) {
        await postIdle(err === PAUSED ? {} : { error: textOf(err) });
      } finally {
        loading = null;
      }
    },

    pause() {
      loading?.abort(PAUSED);
    },

    async delete() {
      let failure = {};
      try {
        await weights.remove();
      } catch (err) {
        if (err.name !== "NoModificationAllowedError") throw err;
        failure = { error: "another tab is using the saved copy: close it, and try again" };
      }
      if (loaded) postMessage({ type: "stored", stored: await weights.stored(), ...failure });
      else await postIdle(failure);
    },

    async generate(request) {
      stopRequested = false;
      try {
        await generate(request);
        postMessage({ type: "done" });
      } catch (err) {
        postMessage({ type: "done", error: textOf(err) });
      }
    },

    stop() {
      stopRequested = true;
    },
  };
  self.onmessage = async ({ data }) => {
    try {
      await requests[data.type](data);
    } catch (err) {
      postMessage({ type: "failed", error: textOf(err) });
    }
  };
}
