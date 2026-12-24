// What the workers of the model pages (/gpt2/, /gemma3/) share: the component,
// the download of its weights, and how a request that failed is reported.

import { transpileToModule } from "/playground/runtime/playground.js";

async function fetchOk(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res;
}

/** The interface of the library `<name>.wasm`, beside the worker. A library
 * exports one, named after its package. */
export async function instantiate(name) {
  const wasm = new Uint8Array(await (await fetchOk(new URL(`./${name}.wasm`, self.location))).arrayBuffer());
  const moduleUrl = await transpileToModule(wasm, name);
  try {
    return (await import(moduleUrl))[name];
  } finally {
    URL.revokeObjectURL(moduleUrl);
  }
}

/** The bytes of the file `model.json`, beside the worker, names as
 * `{ url, sha256, bytes }`, reported as `progress` messages. */
export async function download() {
  const model = await (await fetchOk(new URL("./model.json", self.location))).json();
  const res = await fetchOk(model.url);
  const buf = new Uint8Array(model.bytes);
  const reader = res.body.getReader();
  let done = 0;
  let reported = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    if (done + chunk.value.length > buf.length) throw new Error("the model is larger than expected");
    buf.set(chunk.value, done);
    done += chunk.value.length;
    const now = performance.now();
    if (now - reported > 100) {
      reported = now;
      postMessage({ type: "progress", stage: "download", done, total: buf.length });
    }
  }
  if (done !== buf.length) throw new Error(`the download stopped at ${done} of ${buf.length} bytes`);
  postMessage({ type: "progress", stage: "verify" });
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
  const hex = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
  if (hex !== model.sha256) throw new Error(`the model's SHA-256 is ${hex}, not ${model.sha256}`);
  return buf;
}

let stopRequested = false;

/** Whether a `stop` came since the last request. A zero-delay timeout hands the
 * event loop a turn, so one queued during a token lands before the next. */
export async function stopped() {
  await new Promise((resolve) => setTimeout(resolve, 0));
  return stopRequested;
}

/** Answers `{type:"load"}` and `{type:"generate", ...}` with `handlers`, and
 * reports what either throws as `{type:"error", op, text}`. */
export function serve(handlers) {
  self.onmessage = async ({ data: msg }) => {
    if (msg.type === "stop") {
      stopRequested = true;
      return;
    }
    stopRequested = false;
    try {
      await handlers[msg.type](msg);
    } catch (err) {
      postMessage({ type: "error", op: msg.type, text: String(err?.payload ?? err?.message ?? err) });
    }
  };
}
