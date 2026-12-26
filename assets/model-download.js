// The download of a model page's files over a connection that may stall or
// drop. The weights go on from the byte they stopped at, and are kept in the
// origin private file system (OPFS), so a later visit needs no download.

const SECOND = 1000;
/** How long a connection may send nothing before it is given up. */
const STALL = 15 * SECOND;
const LONGEST_WAIT = 30 * SECOND;
/** The span the shown speed is measured over. */
const RATE_SPAN = 5 * SECOND;

/** The browser's own, whatever the worker puts in its place. */
const connect = self.fetch.bind(self);

/** A connection that failed in a way another attempt may not. */
export class Dropped extends Error {}

/** What has arrived of one transfer, and how it is going. */
export class Meter {
  received = 0;
  #lastAt = performance.now();
  #samples = [];
  #retryAt = 0;

  add(bytes) {
    this.received += bytes;
    this.#lastAt = performance.now();
    this.#samples.push([this.#lastAt, this.received]);
  }

  connecting() {
    this.#retryAt = 0;
    this.#lastAt = performance.now();
    this.#samples = [[this.#lastAt, this.received]];
  }

  waiting(ms) {
    this.#retryAt = performance.now() + ms;
  }

  /** `rate` in bytes a second; `quiet`, the seconds since the last byte;
   * `retry`, the seconds to the next attempt, 0 while connected. */
  state() {
    const now = performance.now();
    while (this.#samples.length > 1 && now - this.#samples[0][0] > RATE_SPAN) this.#samples.shift();
    const [since, before] = this.#samples[0] ?? [now, this.received];
    return {
      rate: now > since ? ((this.received - before) * SECOND) / (now - since) : 0,
      quiet: Math.floor((now - this.#lastAt) / SECOND),
      retry: Math.max(0, Math.ceil((this.#retryAt - now) / SECOND)),
    };
  }
}

/** Resolves after `ms`, or as soon as the browser is back online. */
function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    const settle = (how, value) => {
      clearTimeout(timer);
      self.removeEventListener("online", online);
      signal.removeEventListener("abort", aborted);
      how(value);
    };
    const online = () => settle(resolve);
    const aborted = () => settle(reject, signal.reason);
    const timer = setTimeout(online, ms);
    self.addEventListener("online", online);
    signal.addEventListener("abort", aborted);
    if (signal.aborted) aborted();
  });
}

/** The bytes of `url` from `from` on, as they arrive. */
async function* chunks(url, from, signal) {
  const stall = new AbortController();
  let timer;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => stall.abort(), STALL);
  };
  try {
    arm();
    const res = await connect(url, {
      headers: from > 0 ? { Range: `bytes=${from}-` } : {},
      signal: AbortSignal.any([signal, stall.signal]),
    });
    if (res.status >= 500 || res.status === 408 || res.status === 429) throw new Dropped(`HTTP ${res.status}`);
    if (res.status !== (from > 0 ? 206 : 200)) {
      const refused = new Error(`${url}: HTTP ${res.status}`);
      refused.final = true;
      throw refused;
    }
    const reader = res.body.getReader();
    for (;;) {
      arm();
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } catch (err) {
    if (signal.aborted) throw signal.reason;
    if (err.final) throw err;
    throw new Dropped(String(err));
  } finally {
    clearTimeout(timer);
  }
}

/** What `attempt` returns, made again for as long as it throws `Dropped`. The
 * wait before the next grows until an attempt receives something. */
export async function keepTrying(attempt, meter, signal) {
  let wait = SECOND;
  for (;;) {
    meter.connecting();
    const before = meter.received;
    try {
      return await attempt();
    } catch (err) {
      if (!(err instanceof Dropped)) throw err;
    }
    if (meter.received > before) wait = SECOND;
    meter.waiting(wait);
    await pause(wait, signal);
    wait = Math.min(wait * 2, LONGEST_WAIT);
  }
}

/** Reads `url` from the byte `from()` on into `take`, connecting again while
 * the connection drops or `complete()` is false at its end. */
const transfer = (url, { from, take, complete }, meter, signal) =>
  keepTrying(
    async () => {
      for await (const chunk of chunks(url, from(), signal)) {
        take(chunk);
        meter.add(chunk.length);
      }
      if (!complete()) throw new Dropped(`${url} ended early`);
    },
    meter,
    signal,
  );

/** The bytes of a small file, from its start again after each drop. */
export async function fetchWhole(url, meter, signal) {
  let parts = [];
  await transfer(
    url,
    {
      from: () => {
        parts = [];
        return 0;
      },
      take: (chunk) => parts.push(chunk),
      complete: () => true,
    },
    meter,
    signal,
  );
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

/** The weights `{ url, sha256, bytes }` names, saved under `page`. */
export class Weights {
  #model;
  #dir;
  /** What has arrived, in memory: `{ buf, done }`. */
  #held = null;

  /** Opens the saved copy, and drops that of any other revision. A browser that
   * refuses storage, as a private window may, saves nothing. */
  static async open(page, model) {
    const weights = new Weights();
    weights.#model = model;
    try {
      const models = await (await navigator.storage.getDirectory()).getDirectoryHandle("models", { create: true });
      weights.#dir = await models.getDirectoryHandle(page, { create: true });
      for await (const name of weights.#dir.keys()) {
        if (name !== model.sha256) await weights.#dir.removeEntry(name);
      }
    } catch (err) {
      console.warn("the model cannot be saved:", err);
      weights.#dir = null;
    }
    return weights;
  }

  get total() {
    return this.#model.bytes;
  }

  /** How many bytes need no download. Another tab may have saved more than this
   * one holds. */
  async arrived() {
    return Math.max(this.#held?.done ?? 0, await this.stored());
  }

  /** How many bytes are saved. */
  async stored() {
    return (await this.#file())?.size ?? 0;
  }

  async #file() {
    try {
      return await (await this.#dir?.getFileHandle(this.#model.sha256))?.getFile();
    } catch (err) {
      if (err.name === "NotFoundError") return undefined;
      throw err;
    }
  }

  async remove() {
    this.#held = null;
    if (await this.#file()) await this.#dir.removeEntry(this.#model.sha256);
  }

  /** Forgets what is in memory, once the model holds it. */
  release() {
    this.#held = null;
  }

  /** The whole file, checked. `arriving(done)` hears of each byte count, and
   * `checking()` when only the SHA-256 is left. */
  async read({ arriving, checking }, meter, signal) {
    const { url, sha256, bytes } = this.#model;
    if (!this.#held || this.#held.done < (await this.arrived())) this.#held = await this.#restored();
    const held = this.#held;
    arriving(held.done);
    if (held.done < bytes) {
      const file = await this.#writer(held);
      try {
        await transfer(
          url,
          {
            from: () => held.done,
            take: (chunk) => {
              if (held.done + chunk.length > bytes) throw new Error("the model is larger than expected");
              held.buf.set(chunk, held.done);
              file.write(chunk, held.done);
              held.done += chunk.length;
              arriving(held.done);
            },
            complete: () => held.done === bytes,
          },
          meter,
          signal,
        );
      } finally {
        file.close();
      }
    }
    checking();
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", held.buf));
    const hex = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
    if (hex !== sha256) {
      await this.remove();
      throw new Error(`the model's SHA-256 is ${hex}, not ${sha256}`);
    }
    return held.buf;
  }

  async #restored() {
    const buf = new Uint8Array(this.#model.bytes);
    const file = await this.#file();
    let done = 0;
    if (file) {
      for await (const chunk of file.stream()) {
        buf.set(chunk, done);
        done += chunk.length;
      }
    }
    return { buf, done };
  }

  /** Writes beside `held`. Once the browser has no room for the file, the
   * download goes on in memory alone. */
  async #writer(held) {
    if (!this.#dir) return { write() {}, close() {} };
    const handle = await this.#dir.getFileHandle(this.#model.sha256, { create: true });
    let access;
    try {
      access = await handle.createSyncAccessHandle();
    } catch (err) {
      if (err.name !== "NoModificationAllowedError") throw err;
      throw new Error("another tab is downloading the model: wait for it, or close it, and try again");
    }
    const write = (bytes, at) => {
      if (!access) return;
      try {
        access.write(bytes, { at });
      } catch (err) {
        if (err.name !== "QuotaExceededError") throw err;
        access.truncate(0);
        access.close();
        access = null;
      }
    };
    if (access.getSize() !== held.done) write(held.buf.subarray(0, held.done), 0);
    return { write, close: () => access?.close() };
  }
}
