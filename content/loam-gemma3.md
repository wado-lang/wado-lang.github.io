---json
{
    "title": "Running Gemma 3 on Your GPU, in a Browser Tab",
    "date": "2026-12-24",
    "author": "FUJI Goro",
    "description": "Gemma 3 (270M), compiled from its ONNX graph into Wado, now runs on the reader's own GPU in the browser. It is a 323 MB download, and it generated 139 tokens a second on my MacBook Pro. What changed since the GPT-2 demo, and what a model this small may be good for.",
    "tags": [],
    "index": true
}
---

I'm Goro (gfx), and I develop [Wado](https://wado-lang.org/), a programming
language that compiles to WebAssembly. Three months ago we published a page that
runs [GPT-2 in a browser tab](https://wado-lang.org/blog/loam-gpt2.html). Now
there is one for Gemma 3, and this one runs on your GPU:
[wado-lang.org/gemma3/](https://wado-lang.org/gemma3/).

When I first ran it on my own machine, I was rather moved. The GPT-2 page works,
but it feels like a toy: it runs on the CPU, and all it does is continue your
sentence. Gemma 3 answers a question, and quickly. On my MacBook Pro (M3 Pro,
late 2023), the page reported this:

```text
513 tokens · the first took 1.07 s · then 138.7 tokens/s
```

The first half of this post explains what changed since GPT-2. The second half
is about where the GPU comes from, and what a model this small may be good for.

## What is Gemma 3 270M?

Gemma 3 270M is a small language model that
[Google released in August 2025](https://developers.googleblog.com/en/introducing-gemma-3-270m/).
The page uses the instruction-tuned version, which is trained to follow a
request rather than to continue a text. That training is the main reason it
answers where GPT-2 rambles on.

To try it, open the page in Chrome, download the model, and ask something. The
download is 323 MB. No server runs the model, and your question never leaves the
tab.

## From GPT-2 to Gemma 3

The two pages are built the same way. Loam, a package written in Wado, reads a
model's ONNX graph at build time and writes it out as Wado source code, which
compiles to a WebAssembly component. In other words, the model is compiled ahead
of time, not interpreted by a runtime. The
[GPT-2 post](https://wado-lang.org/blog/loam-gpt2.html) explains this from the
beginning, so I won't repeat it here.

That post ended with a list of what was next: a KV cache, WebGPU, 4-bit weights,
and no more axis names written by hand. Gemma 3 uses all four.

### WebGPU

The code Loam generates calls a _backend_ for each tensor operation. GPT-2's page
uses the CPU backend, and Gemma's uses the WebGPU one. The weights go to the GPU
once and stay there.

What costs time here is waiting. Reading a result back from the GPU means
waiting until it has finished, so doing that for every token is slow. Instead,
the model picks a token on the GPU and feeds it to its own next step, and the
page reads back eight tokens at a time. This is the call, from
[the page's source](https://github.com/wado-lang/wado-lang.github.io/tree/main/gemma3):

```wado
let decoded = gemma::decode(
    &mut it.on,             // the WebGPU backend
    &token_ids([last]),
    &mask_of(it.seen + 1),
    &it.cache,
    STEP,                   // 8
    &Sampling {},
    &mut it.model,
);
```

### A KV cache

The first version of the GPT-2 demo recomputed the whole text for every token.
Gemma's graph takes back what attention computed for the earlier tokens, so each
step computes only the new one. That is `it.cache` above. It stays on the GPU
too.

### 4-bit weights

The page uses a 4-bit export of the model. It holds 270 million weights in
323 MB, while GPT-2's page downloads 655 MB for 124 million. The weights stay
packed on the GPU, and the kernels unpack them as they multiply.

### No axis names by hand

GPT-2's import had to list which axis of each tensor meant what. Gemma's doesn't.
This is the whole import, except that I shortened the URL and left out the hash
that pins the file:

```wado
use gemma from "https://huggingface.co/onnx-community/gemma-3-270m-it-ONNX/resolve/…/onnx/model_q4.onnx"
    with {
        type: "onnx",
        generator: {
            module: "wado-lang:loam",
            options: {
                dims: { batch_size: 1 },
                last: { logits: 1 },
                decode: { ids: "input_ids", mask: "attention_mask", logits: "logits" },
            },
        },
    };
```

It names a file on Hugging Face, and what you get is a typed Wado module. The
tokenizer comes the same way, from the model's `tokenizer.json`.

## Where the GPU comes from

A Wado program doesn't know whether it is in a browser. It uses the GPU through
[`wasi:webgpu`](https://wado-lang.org/docs/stdlib-wasi-webgpu.html), a typed
interface that a host provides, just as it writes to `Stdout`. On the command
line, `wado run-webgpu` provides it on top of the native graphics API. On the
page, a small JavaScript shim provides it on top of the browser's WebGPU. Loam
itself is the same in both.

By the way, this shows in the types as well. A function that uses the GPU has to
say so in its signature, and the compiler rejects one that doesn't.

## Is it practical?

Personally, I think it may well be. The download is only about 300 MB, which is
small enough to consider for a real web app.

That said, 270 million weights is small for a language model, and you shouldn't
rely on what it knows. When we asked it why the sky is blue, it named Rayleigh
scattering, which is right, and then explained it wrongly.

On the other hand, Google built this model to be fine-tuned for narrow tasks,
such as classifying a text or extracting data from it. There the text is in front
of the model, so what it knows matters less. A web app could do such work with no
API key and no cost per request, and without sending the text anywhere. We
haven't tried a fine-tuned one on the page yet.

## What doesn't work well yet

- The page needs Chrome or Chromium 137+ with WebGPU.
- An answer stops at about 512 tokens, and each question starts a new
  conversation. The 513 tokens above are an answer that reached that limit.
- The browser is probably slower than native, but we haven't measured by how
  much. For reference, the same 4-bit graph generates 488 tokens a second from
  the command line on an NVIDIA RTX 4060 Ti, in
  [Loam's benchmarks](https://github.com/wado-lang/wado/blob/main/package-loam/benchmark/README.md).
  That is a different GPU and a different prompt, so the two numbers can't be
  compared directly.

## Summary

Gemma 3 270M now runs in a browser tab, on your own GPU, compiled from its ONNX
graph into Wado. Compared with GPT-2 three months ago, it answers questions, it
is fast, and the download is half the size.

If you have Chrome and a GPU, please [try it](https://wado-lang.org/gemma3/). If
you want to know how it works,
[`package-loam`](https://github.com/wado-lang/wado/tree/main/package-loam) is
the place to look. I hope it makes you want to put a small model in a page of
your own.

_Gemma is provided under and subject to the Gemma Terms of Use found at
[gemma.ai/resources/terms](https://gemma.ai/resources/terms/)._
