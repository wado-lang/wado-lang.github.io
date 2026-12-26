---json
{
    "title": "Running in Lockstep: Wado, WASI 0.3, and the Road to Component Model 1.0",
    "date": "2026-07-12",
    "author": "FUJI Goro",
    "description": "WASI 0.3 is out, and the Bytecode Alliance has published the road to Component Model 1.0. This post covers what changed, what is still missing, and what it all looks like from Wado, a language built for this platform.",
    "tags": [],
    "index": true
}
---

In June 2026, two things happened in the WebAssembly world in the same week. On
June 8, the Bytecode Alliance published
[The Road to Component Model 1.0](https://bytecodealliance.org/articles/the-road-to-component-model-1-0),
which describes what is left before the Component Model reaches a stable 1.0. And
on June 11,
[WASI 0.3 was ratified](https://bytecodealliance.org/articles/WASI-0.3). This is
the release that makes async native to components.

For most languages, this is news about infrastructure. For Wado, it is about the
only platform it has, as I wrote in [the first post](/blog/hello.html).

In the first half of this post, I look at what WASI 0.3 changed and what is still
missing on the way to 1.0. In the second half, I show what the platform looks like
from Wado.

## What did WASI 0.3 change?

The main feature is async, and what matters most is where async lives now.

In WASI 0.2, every component had its own event loop. That works until you combine
two components. There are then two loops, which have no common way to wait, and no
way to pass a stream from one to the other. WASI 0.3 is rebuilt on the Component
Model's own async, so that "the host is now the one in charge of managing the one
event loop that is shared by all components". In other words, components that use
async can now be combined, because there is only one loop.

The Canonical ABI, which defines how values cross a component boundary, has three
new constructs:

- `stream<T>`: an owned handle for streaming data
- `future<T>`: an owned handle for a single async result
- `async func`: a function you can import and export directly

The model is _completion-based_, not _readiness-based_. You start an operation and
are told when it is done, as with Linux's `io_uring` or Windows' IOCP.

Migration from 0.2 should be easy. According to the announcement, most of the
changes in the interfaces are "entirely mechanical". What took three steps in WASI
0.2 (`start-foo`, `finish-foo` and `subscribe`) is now a single `async func`, and
`input-stream` and `output-stream` are now just `stream<u8>`.

`wasi:http` is a good example. The old `proxy` world is gone, and there are two
worlds instead. `service` imports a client and exports a handler. `middleware` is a
service that also imports a handler, so you can chain several of them and pass a
request through.

You can use all this today. Wasmtime 46 ships WASI 0.3.0 with Component Model async
enabled by default, and `jco` supports it in JavaScript. The toolchains for guest
languages, such as Rust, Go and Python, are in progress.

## What is left before 1.0?

The other article quotes Luke Wagner: "We can start using this stuff now." The
Component Model is indeed already used in production. Still, a formal 1.0 needs
work in five areas: the ABI, browser support, making it easier to implement, the
ecosystem, and the expressivity of WIT, its interface definition language.

By the way, there are two 1.0s here. WASI is a layer on top of the Component Model,
so WASI 1.0 comes after Component Model 1.0.

### The ABI is the biggest problem

I think the ABI matters most of the five. Today, passing a list or a string
depends on a function called `cabi_realloc`, which allocates memory on the
receiving side. The article mentions heap fragmentation, but that is not the only
problem. Every such value that crosses a component boundary causes small
allocations and frees, and this overhead is real.

It also means that every guest has to bring a serious allocator of its own. You
might expect a language with Wasm GC to be free from this, but it isn't. The host's
collector manages GC objects, while the Canonical ABI works on linear memory. So we
had to write a full free-list allocator, with bins, splitting and coalescing, in
[`allocator.wado`](https://github.com/wado-lang/wado/blob/main/wado-compiler/lib/core/allocator.wado).
In other words, Wado is a garbage-collected language that ships its own `malloc`,
and the speed of that `malloc` limits the speed of the boundary.

There are two plans to improve this.

- **The lazy ABI.** A function returns opaque handles instead of values, and the
  caller decides where in memory to put each value. It is an option in a 0.3.x
  release first, and becomes the default at 1.0, so it breaks nothing.
- **The GC ABI.** GC objects cross the boundary directly, without going through
  linear memory. For a language like Wado, this is the clean solution, because it
  wouldn't need the allocator at all.

Both look good on paper, but there is nothing to benchmark yet.

The GC ABI in particular is still
[a pre-proposal](https://github.com/WebAssembly/component-model/issues/525). To be
frank, it is disappointing and frustrating that this is taking so long. That said,
I understand why. The main languages that target Wasm are C and Rust, and neither of
them uses Wasm GC.

I wrote in the first post that WASI 0.3's async ABI is complicated, and that it
reminds me of the second-system syndrome. As for async, I don't see anything on the
road to 1.0 that makes it simpler. The Component Model and WASI are wonderful, but
this concern remains.

## What does it look like from Wado?

This is a complete `wasi:http/service` handler in Wado:

```wado
use { Request, Response, ErrorCode, Headers, Trailers } from "wasi:http";

export async fn handle(request: Request) -> Result<Response, ErrorCode> with Response {
    let [body_rx, body_tx] = Stream::<u8>::new();
    let [trailers_rx, trailers_tx] = Future::<Result<Option<Trailers>, ErrorCode>>::new();

    let headers = Headers::new();
    let [response, _body] = Response::new(move headers, Some(move body_rx), move trailers_rx);
    response.set_status_code(200);

    task return Ok(move response);

    body_tx.write_all("Hello from Wado!\n".bytes().collect());
    (move body_tx).drop();

    (move trailers_tx).write(Ok(null));
}
```

`wado serve` compiles it to a component and runs it on Wasmtime:

```
$ wado serve handler.wado
HTTP server listening on http://0.0.0.0:8080/

$ curl -i http://127.0.0.1:8080/
HTTP/1.1 200 OK
transfer-encoding: chunked

Hello from Wado!
```

What WASI 0.3 added is in the language as it is, with no glue code:

- `async fn` is an `async func` of the Component Model.
- `Stream<u8>` and `Future<…>` are `stream<u8>` and `future<…>`.
- `task return` hands the response back without ending the function. So the handler
  goes on to write the body and the trailers after that.

You write types only where a stream or a future is created. In the other places,
such as `Some`, `Ok` and `task return`, the compiler knows them from the context.

### The standard library is generated from WIT

So where does the signature of `handle` come from? It is in Wado's standard library:

```wado
#[cm("wasi:http/handler@0.3.0")]
pub interface Handler {
    #[cm("wasi:http/handler@0.3.0#handle")]
    async fn handle(request: Request) -> AsyncCall<Result<Response, ErrorCode>>;
}
```

Nobody wrote this file by hand. A tool called `wado-from-idl` generates it from
Wasmtime's WIT for WASI 0.3. The `#[cm(...)]` attributes hold the exact names in
the Component Model, and what changes is only the style of the names, from
`kebab-case` to `PascalCase`.

### WASI interfaces are effects

Suppose that a handler sends an HTTP request itself. It then needs `Client`, and
says so in its type: `-> Result<Response, ErrorCode> with Client`. This `with` is
not a feature for HTTP. It is Wado's effect system, and `Client` is an interface of
WASI.

You can define such an interface yourself, too. For example, Wado's logging library,
[`core:log`](/docs/stdlib-core-log.html), declares `interface Log`, and whatever
receives the logs is a handler of that effect. In other words, one construct,
`interface`, serves as a WASI interface, as an import or export of a component, and
as an effect of your own.

### Wado generates WIT, too

It also works in the other direction. The compiler generates WIT from your
declarations and puts it into the component. So you can use a component written in
Wado from any other language that supports the Component Model.

When both sides are Wado, it skips the Canonical ABI and shares GC objects directly,
with no allocator involved. This is what the GC ABI would bring to other languages,
but for now it works only between Wado and Wado.

## Wado and WIT use the same words

All of this fits well because we didn't design a type system first and then map it
to WIT. Wado's types are WIT's types:

| WIT | Wado | Example |
| --- | --- | --- |
| `interface` | `interface` | `interface handler` → `interface Handler` |
| `record` | `struct` | `record instant` → `struct Instant` |
| `variant` | `variant` | `variant error-code` → `variant ErrorCode` |
| `enum` | `enum` | `enum advice` → `enum Advice` |
| `flags` | `flags` | `flags open-flags` → `flags OpenFlags` |
| `resource` | `resource` | `resource request` → `resource Request` |
| `world` | `world` | `world service` → `world Service` |
| `func` | `fn` | `now: func() -> mark` → `fn now() -> Mark` |
| `async func` | `async fn … -> AsyncCall<T>` | `handle: async func(...)` → `async fn handle(...) -> AsyncCall<…>` |
| `stream<T>` / `future<T>` | `Stream<T>` / `Future<T>` | `option<stream<u8>>` → `Option<Stream<u8>>` |
| `tuple<a, b>` | `[a, b]` | `tuple<request, future<…>>` → `[Request, Future<…>]` |
| `option` / `result` / `list` | `Option` / `Result` / `List` | `list<u8>` → `List<u8>` |

The whole `wasi:*` part of the standard library is generated this way. If you can
read WIT, you can read it, because it is almost the same document.

## Try it yourself

You can run the handler above on Linux (`x86_64` and `aarch64`) and on macOS (Apple
Silicon). This downloads the latest release and verifies its checksum:

```sh
BASE=https://github.com/wado-lang/wado/releases/latest/download
ASSET="wado-$(uname -s | tr A-Z a-z)-$(uname -m).tar.gz"

curl -fsSLO "$BASE/$ASSET"

# Verify against the checksums published with the release
if command -v shasum >/dev/null; then
  curl -fsSL "$BASE/SHA256SUMS.txt" | shasum -a 256 --ignore-missing -c -
else
  curl -fsSL "$BASE/SHA256SUMS.txt" | sha256sum --ignore-missing -c -
fi

tar xzf "$ASSET"
```

Save the handler as `handler.wado`, run `wado serve handler.wado`, and then `curl`
it. If you prefer to build from source and have a Rust toolchain, use
`cargo install --git https://github.com/wado-lang/wado wado-cli`.

## Summary

WASI 0.3 made async a part of the platform, and there is now a plan for Component
Model 1.0. Of what is left, the ABI matters most to Wado.

Wado is not 1.0 either. It is experimental, and it waits for what the platform has
yet to finish: the Component Model in browsers, GC objects across component
boundaries, and the lazy ABI. That is what it means to build a language for one
platform, instead of porting a language to it. Wado's schedule is the platform's
schedule.
