---json
{
    "title": "Gemma 3 on Your GPU, in a Browser Tab",
    "date": "2026-12-24",
    "author": "FUJI Goro",
    "description": "A 323 MB download, no server, and answers at 139 tokens a second on a MacBook Pro. Gemma 3 (270M), compiled from its ONNX graph into Wado, now runs on the reader's own GPU through wasi:webgpu.",
    "tags": [],
    "index": true
}
---

Open [wado-lang.org/gemma3/](https://wado-lang.org/gemma3/) in Chrome, download
the model, and ask it something. The answer comes from Gemma 3, the 270M
instruction-tuned model Google released in 2025, and it is computed on your own
GPU. No server runs the model, and the question never leaves the tab.

On a MacBook Pro, the page reported this:

```text
513 tokens · the first took 1.07 s · then 138.7 tokens/s
```

That is far faster than anyone reads. In September we put
[GPT-2 in a browser tab](https://wado-lang.org/blog/loam-gpt2.html). It ran on
the CPU, it could only continue a sentence, and the post said plainly that it
didn't show speed. This one does.

## What changed since GPT-2

Both pages work the same way. **Loam**, a package written in Wado, reads a
model's ONNX graph at build time and writes it out as Wado source, which
compiles to a WebAssembly component. The
[GPT-2 post](https://wado-lang.org/blog/loam-gpt2.html) explains that from zero.
It ended with a list of what was next. Gemma 3 uses all four items.

### WebGPU

Loam's generated code calls a _backend_ for every tensor operation. The GPT-2
page uses the CPU one, and the Gemma page the WebGPU one. The weights go to the
GPU once and stay there. The host only records work and submits it.

Waiting for the GPU is what costs time. Reading a result back stops everything
until the device has finished, so the page doesn't do it for each token. The
model picks a token on the GPU, feeds it to its own next step, and hands back
eight tokens at a time:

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

GPT-2 as we first released it reran over the whole text for every token. Gemma's
graph takes back what attention computed for the earlier tokens, so a step
computes only the new one. That is `it.cache` above, and it too stays on the
GPU.

### 4-bit weights

The page uses a 4-bit export of the model: 323 MB for 270 million weights, where
GPT-2's page downloads 655 MB for 124 million. The weights stay packed on the
GPU, and the kernels unpack them as they multiply.

### No axis names by hand

GPT-2's import had to say which axis of each tensor meant what. Gemma's says
nothing of the kind. This is the whole import, but for the pinned hash:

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

The import names a file on Hugging Face, and what comes out is a typed Wado
module. The tokenizer is imported the same way, from the model's
`tokenizer.json`.

## The GPU is an interface

A Wado program doesn't know it is in a browser. It reaches the GPU through
[`wasi:webgpu`](https://wado-lang.org/docs/stdlib-wasi-webgpu.html), a typed
interface that some host provides, the way it reaches `Stdout`. From the command
line, `wado run-webgpu` provides it, on the native graphics API. On the page, a
small JavaScript shim does, on the browser's own WebGPU. Loam is the same on
both.

The types show it, too. A function that touches the GPU must say so in its
signature, and the compiler rejects one that doesn't.

## What it's good for

270 million weights is a small model. It writes fluent answers and states wrong
facts in the same voice. Asked why the sky is blue, it names Rayleigh scattering
and then explains it badly. Don't ask it for knowledge.

A model this size suits narrow work on text you give it: sorting a message into
a category, or pulling the fields out of a paragraph. Google
[built the 270M](https://developers.googleblog.com/en/introducing-gemma-3-270m/)
to be fine-tuned for such tasks. A web app could do that work with no API key,
no cost per request, and nothing sent anywhere. The price is one 323 MB
download.

## Where it stands

- It needs Chrome or Chromium 137+ with WebGPU.
- An answer stops at about 512 tokens, and each question starts a new
  conversation.
- The browser isn't the fastest place to run it. From the command line, the same
  4-bit graph generates 488 tokens a second on an NVIDIA RTX 4060 Ti, in
  [Loam's benchmarks](https://github.com/wado-lang/wado/blob/main/package-loam/benchmark/README.md).
  That is another machine and another prompt, so it isn't a measure of what the
  browser costs. We haven't measured that yet.

Try the [demo](https://wado-lang.org/gemma3/), or read
[its source](https://github.com/wado-lang/wado-lang.github.io/tree/main/gemma3)
and [`package-loam`](https://github.com/wado-lang/wado/tree/main/package-loam).

_Gemma is provided under and subject to the Gemma Terms of Use found at
[gemma.ai/resources/terms](https://gemma.ai/resources/terms/)._
