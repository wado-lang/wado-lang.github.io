---json
{
    "title": "Loam Is Becoming a Practical ONNX Compiler",
    "date": "2026-12-25",
    "author": "FUJI Goro",
    "description": "Loam compiles an ONNX model into Wado source code. In three months it has gained a WebGPU backend, a TPU backend, and 75 more operators. Gemma 3 runs on your GPU inside this post, and gpt-oss-20b runs on a GPU with 8 GB of memory.",
    "tags": [],
    "index": true
}
---

This is Gemma 3, a small language model from Google, running on your own GPU. If
you are in Chrome, download the model (323 MB) and ask it something:

<!-- demo: gemma3 -->

It is also at [wado-lang.org/gemma3/](https://wado-lang.org/gemma3/), if you want
it on a page of its own.

What runs here is the output of Loam, a package written in Wado that compiles an
ONNX model into Wado source code.
[When I wrote about it in September](https://wado-lang.org/blog/loam-gpt2.html),
Loam ran GPT-2 on the CPU, and the demo felt like a toy. This one moved me a
little when I first ran it. On my MacBook Pro (M3 Pro, late 2023) it answers at
138.7 tokens a second.

This post covers the three things that changed in between: a WebGPU backend, a TPU
backend, and many more operators. After that, I look at how practical Loam is now.

## One model, three backends

The code Loam generates doesn't say where it runs. It is generic over a
_backend_, and the program that uses it picks one. This is Loam's Gemma 3
example, trimmed:

```wado
pub struct Model<affine Bk: Backend> {
    backend: Bk,
    model: gemma::Model<Bk>,
    cache: gemma::Cache<Bk>,
    // …
}
```

There are three backends now: one for the CPU, one for WebGPU, and one for XLA,
which is the way to a TPU. In other words, moving a model from one device to another changes one argument, not the
model.

Under that shared interface, WebGPU and a TPU need almost opposite things from a
compiler.

### WebGPU: Loam does everything

WebGPU has no compiler for a model. It runs the shaders you give it, one
dispatch at a time. So Loam writes every shader, decides which operations to
merge into one, and schedules them.

For a language model that generates one token at a time, the kernels are not the
only cost. Each dispatch costs something, and reading a result back makes the CPU
wait for the GPU. So everything stays on the GPU: the weights, the attention
cache, and even the token just picked, which feeds the next step there. The demo
above reads back only once every 8 tokens.

This works both in and out of the browser, because Loam reaches the GPU through [`wasi:webgpu`](https://wado-lang.org/docs/stdlib-wasi-webgpu.html). The
browser serves that interface with its own WebGPU, and `wado run-webgpu` serves
it on the command line.

### TPU: Loam hands the graph over

A TPU is the other way around. The only public way in is XLA, Google's compiler,
which takes a whole program and does the fusing and scheduling itself. So for a
TPU, Loam writes the whole graph out as StableHLO, the language XLA reads, and
hands it over through PJRT, XLA's plugin interface. `wado run-pjrt` is the
command that does this.

And it runs on a real TPU. On one Cloud TPU v5e chip, Gemma 3 picks the same
tokens as onnxruntime, the standard runtime for ONNX, and generates 317 tokens a
second. JAX, which reaches the TPU through XLA too, does 395 with the same number
types, so Loam still has some way to go. gpt-oss-20b hasn't run on a TPU yet, but
it picks onnxruntime's tokens on XLA's CPU plugin, which takes the same path.

## From 37 operators to 112

An ONNX model is a graph of _operators_, such as `MatMul` or `Softmax`. If a
model uses one that Loam doesn't know, the build stops and names it. So the
operators Loam knows decide which models you can bring.

In September, Loam knew 37, enough for GPT-2 and a few small models. Now it knows 112. Most of the new ones are ordinary: comparisons,
trigonometry, bitwise operations, activation functions.

The ones that matter most for language models are not in the ONNX standard at
all. Models exported for real use rely on onnxruntime's own extensions:

- `GroupQueryAttention` is attention with its cache, as one operator.
- `MatMulNBits` and `GatherBlockQuantized` read weights packed into a few bits
  each, 4 in the demo. They are why it is a 323 MB download.
- `QMoE` is a quantized mixture of experts, which gpt-oss is built from.

Of course, supporting an operator means computing the right numbers. Loam's test
suite has 326 small models, which cover every operator it supports, and compares
each answer with onnxruntime's.

## Is it practical?

Speed first. These are from
[Loam's benchmarks](https://github.com/wado-lang/wado/blob/main/package-loam/benchmark/README.md):
Gemma 3 (270M) generating 32 tokens on an NVIDIA RTX 4060 Ti, from the command
line, without quantization.

| Implementation     |   Tokens/s |
| ------------------ | ---------: |
| **Loam, WebGPU**   | **295.50** |
| llama.cpp, Vulkan  |     264.95 |
| onnxruntime, CUDA  |     155.15 |
| onnxruntime, WebGPU |    107.12 |
| **Loam, CPU**      |   **3.04** |

Loam is the fastest here. That said, this is one small model on one GPU, and
llama.cpp reads the weights in 16 bits where the others read 32. On GPT-2, onnxruntime with CUDA is still faster than Loam. And the
last row is as bad as it looks: the CPU backend is there to get the answers right,
not to be used.

Larger models run too. gpt-oss-20b, OpenAI's open model, has 12 GB of weights, and
Loam runs it on the same GPU, which has 8 GB of memory. It keeps as many of the
model's experts on the GPU as fit, computes the rest on the CPU, and generates 45
tokens a second.

As for the demo, 270 million weights is small for a language model, so don't rely
on what it knows. When we asked it why the sky is blue, it named Rayleigh
scattering, which is right, and then explained it wrongly. Still, I think a model
of this size is practical. Google
[built it to be fine-tuned](https://developers.googleblog.com/en/introducing-gemma-3-270m/)
for narrow tasks, such as classifying a text or extracting data from it. At about
300 MB, a web app could ship one and do that work with no server and no API key.

## What's still missing

Loam's goal is to run every model onnxruntime runs, and it isn't there yet:

- Many operators are left. Recurrent networks (`LSTM`, `GRU`), loops (`Loop`,
  `Scan`), and image operators such as `Resize` are the large groups.
- It reads quantized weights only through onnxruntime's operators above. ONNX's
  own, such as `QuantizeLinear` and `DequantizeLinear`, are not done.
- On a TPU it computes Gemma 3 in `f32`. JAX does it in `bf16`, a 16-bit float
  that TPUs are built for, at 1,128 tokens a second.
- In the browser, it needs Chrome or Chromium 137+ with WebGPU.

The [roadmap](https://github.com/wado-lang/wado/blob/main/package-loam/TODO.md)
has the full list.

## Summary

Three months ago, Loam was a demonstration that a model can be compiled into Wado.
Now it runs current models on a GPU, at a speed comparable to the established
runtimes, from the same source in a browser and on the command line. By the way,
Loam itself is a Wado program, so this also shows what the language can do.

If you have an ONNX model you want to run,
[`package-loam`](https://github.com/wado-lang/wado/tree/main/package-loam) says how
to start. If the build stops at an operator Loam doesn't know, please
[tell us which one](https://github.com/wado-lang/wado/issues).

_Gemma is provided under and subject to the Gemma Terms of Use found at
[gemma.ai/resources/terms](https://gemma.ai/resources/terms/)._
