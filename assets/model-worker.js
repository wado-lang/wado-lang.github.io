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
//   carry a `Meter`'s state, and `download` also `done` and `total`.
// - `{type:"ready", stored, ...}` with what the page's `load` returns.
// - `{type:"stored", stored, error?}`: `delete` was asked for a loaded model.
// - `{type:"text", ...}` and `{type:"done", error?}` from `generate`.
// - `{type:"failed", error}`: nothing more can be asked for.

import { Dropped, fetchWhole, keepTrying, Meter, Weights } from "./model-download.js";

/** Why a load stopped when the reader asked it to. */
const PAUSED = new Error("paused");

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
      const json = await fetchWhole(beside("model.json"), meter, new AbortController().signal);
      weights = await Weights.open(name, JSON.parse(new TextDecoder().decode(json)));
    },
  );
}

async function postIdle(fields = {}) {
  const [done, stored] = [await weights.arrived(), await weights.stored()];
  postMessage({ type: "idle", done, total: weights.total, stored, ...fields });
}

/** The interface of the library `<name>.wasm`, beside the worker. A library
 * exports one, named after its package. */
async function instantiate(name, enter, meter, signal) {
  enter("program");
  const wasm = await fetchWhole(beside(`${name}.wasm`), meter, signal);
  enter("transpile");
  return keepTrying(
    async () => {
      let moduleUrl;
      try {
        const { transpileToModule } = await import("/playground/runtime/playground.js");
        moduleUrl = await transpileToModule(wasm, name);
        return (await import(moduleUrl))[name];
      } catch (err) {
        // The runtime downloads the rest of itself, and says only this of it.
        if (err instanceof TypeError && /fetch|network/i.test(err.message)) throw new Dropped(err.message);
        throw err;
      } finally {
        if (moduleUrl) URL.revokeObjectURL(moduleUrl);
      }
    },
    meter,
    signal,
  );
}

/** The component and its weights, downloaded side by side. */
async function fetchModel(name, abort) {
  const meters = { weights: new Meter(), program: new Meter() };
  let weightsStage = "download";
  let programStage = "transpile";
  let done = await weights.arrived();
  const state = () => {
    if (weightsStage === "download") return { stage: "download", done, total: weights.total, ...meters.weights.state() };
    if (weightsStage) return { stage: weightsStage };
    return { stage: programStage, received: meters.program.received, ...meters.program.state() };
  };
  return reporting(state, async (report) => {
    const enter = (stage) => {
      programStage = stage;
      report();
    };
    program ??= instantiate(name, enter, meters.program, abort.signal).catch((err) => {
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
      meters.weights,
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
        const fields = await load(component, bytes);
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
