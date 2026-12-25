---json
{
    "title": "GPT-2 in a Browser Tab, Compiled Ahead of Time",
    "date": "2026-09-28",
    "author": "FUJI Goro",
    "description": "Loam compiles an ONNX model into ordinary Wado source code at build time, and checks the shapes of its tensors as types. GPT-2 now runs that way in the browser. This post explains how, for programmers who know neither machine learning nor Wado.",
    "tags": [],
    "index": true
}
---

_Update, December 2026: this post describes Loam as it was in September. A good part
of the plan at the end is done now, and
[a newer post](/blog/loam-onnx-compiler.html) covers what changed._

GPT-2 is a language model that OpenAI released in 2019. Its smallest version now
runs in the browser, compiled from Wado. If you are in Chrome, open
[wado-lang.org/gpt2/](https://wado-lang.org/gpt2/), type "Hello, my name is" and
press Generate. It continues the sentence, one word at a time.

There is no server that runs the model. The page downloads the _weights_ from
Hugging Face once. They are the 124 million numbers that training produced, 548 MB in
total. After that, everything is computed in your tab, and your prompt never leaves
it.

Nobody ported GPT-2 to Wado by hand. Loam, a package written in Wado, reads GPT-2's
model file at build time and writes ordinary Wado source code, which is then compiled
to WebAssembly (Wasm) like any other program.

In the first half of this post, I explain what GPT-2 does and what a model file is. In
the second half, I look at how Loam compiles it. You don't need to know machine
learning, or Wado. If you have read some Rust or TypeScript, you can read the Wado code
here. For the language itself, see [the first post](/blog/hello.html).

## What does a language model do?

A language model is one function. Given the text so far, it gives a score to every
possible next piece of text.

These pieces are called _tokens_. A token is a whole word, a part of a word, or
punctuation. GPT-2 knows 50,257 of them, and each one has a number. Our prompt becomes
five tokens:

```text
"Hello, my name is"  →  [15496, 11, 616, 1438, 318]
                          Hello  ,  ␣my ␣name ␣is
```

The model takes these numbers and returns 50,257 scores, one for each token it knows.
The page picks the token with the highest score, appends it to the text, and asks
again. That loop is all there is to generating text. This is the loop in the page's
worker, trimmed:

```js
const ids = Array.from(api.encode(prompt));
for (let i = 0; i < steps; i++) {
  ids.push(api.nextToken(ids));
  post({ type: "text", text: api.decode(ids) });
}
```

Always picking the highest score is called _greedy decoding_. It is the simplest
strategy, and it is deterministic: the same prompt always gives the same continuation.

## What is a tensor?

Inside `nextToken`, the model works on _tensors_. A tensor is a flat array of numbers
with a _shape_, which says how to read the array. In JavaScript, you could write one
like this:

```js
const hidden = {
  data: new Float32Array(1 * 5 * 768),
  shape: [1, 5, 768],
};
```

Each number in the shape is the length of an _axis_, and each axis has a meaning. Here,
the first is the batch (how many prompts at once: 1), the second is the sequence (how
many tokens: 5), and the third is the embedding (how many numbers describe one token:
768). So the first token is `data[0]` to `data[767]`, the second starts at `data[768]`,
and so on.

Shapes are where bugs hide. Suppose that two axes happen to have the same length, and
the code mixes them up. Nothing crashes. The code reads the right numbers in the wrong
order, and returns wrong numbers that look like any other numbers.

## What is inside GPT-2?

This is the whole of GPT-2. I left out the batch axis, since the page always runs one
prompt:

```text
token ids                              [Seq]
  │ look each id up in a table          wte: 50,257 × 768
  │ add a row for each position         wpe:  1,024 × 768
  ▼
hidden                                 [Seq, 768]
  │ ┌─ repeat 12 times ────────────────────────────────┐
  │ │ attention: each token looks back at the earlier  │
  │ │   ones, in 12 heads of 64 numbers each           │
  │ │ MLP: each token on its own, 768 → 3,072 → 768    │
  │ └──────────────────────────────────────────────────┘
  │ normalize, then score against every token
  │                                     768 × 50,257
  ▼
scores                                 [Seq, 50,257]
```

There are three kinds of step:

- **Attention** is where tokens see each other. The 768 numbers of a token are split
  into 12 _heads_ of 64, and each head looks for a different kind of connection between
  tokens.
- **MLP** is a small neural network applied to each token separately. It widens the 768
  numbers to 3,072, and then narrows them back to 768.
- **Normalize** rescales the numbers of each token to a steady range before the next
  step reads them. This also happens inside each of the 12 blocks, though the diagram
  shows only the last one.

`nextToken` reads only the last row of `scores`, which is for the token after the
prompt.

Attention only looks backward. Token 3 can see tokens 1 to 3, but not token 4, because
token 4 doesn't exist yet when it is predicted. GPT-2 does this with a mask, a
precomputed table of 1,024 × 1,024 that says which position can see which. Both the mask
and the position table `wpe` end at 1,024, and that is why GPT-2 reads at most 1,024
tokens.

The 124 million weights are the contents of these tables: `wte`, `wpe`, and the ones
inside the 12 blocks, 148 tensors in all. The file that holds them is called a
_checkpoint_. In other words, the weights are the data, and the diagram above is the
code.

## So what is ONNX?

Models are usually built in Python with PyTorch. To run one somewhere else, you export it
to [ONNX](https://onnx.ai/), a standard file format for models. An ONNX file holds a
_graph_, which is a list of steps. Each step is an _operator_, such as `MatMul` (matrix
multiplication), `Add` or `Softmax`, and reads the outputs of earlier steps. You can
think of a spreadsheet, where each cell is a formula over other cells.

So an ONNX file is the code of the model, and not only its numbers. Everything in the
diagram is there, down to each multiplication and addition. For example, these are three
lines from the attention in GPT-2's first block, with the names shortened:

```text
"MatMul_output_0"  = MatMul ("Transpose_output_0", "Transpose_3_output_0")
"Div_output_0"     = Div ("MatMul_output_0", "Add_output_0")
"Softmax_output_0" = Softmax <axis = -1> ("Add_1_output_0")
```

Each line has the name of its output, the operator, and the outputs it reads. The ONNX
specification defines what each operator computes, so any program that implements the
operators can run the model, without Python or PyTorch.

GPT-2's graph begins like this, in ONNX's text format:

```text
torch_jit (int64[batch_size, sequence_length] input_ids, …) => (float[batch_size, sequence_length, 50257] logits, …)
```

This line gives the names and shapes of the inputs and outputs. `batch_size` and
`sequence_length` are names, not numbers, because the file leaves them open. `logits` is
what I called scores.

The graph has 3,095 steps, and most of them never touch the weights. 1,215 of them are
constants, and hundreds more compute _shapes_, such as "how long is the prompt?" and
"multiply that by 12". That is because PyTorch records the code that a model runs, and
such code asks for sizes all the time, as in `x.view(x.size(0), -1)`. This will matter
later.

An ONNX file can hold the weights as well, and Hugging Face's export of GPT-2 does. Loam
keeps the two apart. At build time it reads the graph, which is 3.5 MB of text without the
weights, and the page downloads only the checkpoint. Hugging Face distributes GPT-2's
checkpoint as [safetensors](https://huggingface.co/docs/safetensors/), which is a JSON
header followed by raw bytes. This is one entry in the header of the file the demo loads:

```json
"transformer.wte.weight": { "dtype": "F32", "shape": [50257, 768], "data_offsets": [0, 154389504] }
```

In JavaScript, you would read the header with `JSON.parse`, and then make a
`Float32Array` over the bytes of each entry. The offsets count from the end of the header.

## Interpret or compile?

The usual way to run an ONNX file is a _runtime_. For example,
[transformers.js](https://huggingface.co/docs/transformers.js/) runs models in the browser
with [onnxruntime-web](https://onnxruntime.ai/docs/tutorials/web/). It loads the graph as
data and goes through it at run time. For each step, it calls a _kernel_, which is a tuned
implementation of one operator.

Loam is a compiler instead. It reads a graph at build time, and writes a Wado program that
does exactly the steps of that graph and nothing else. If you have used template engines,
you may know the same difference there. Some read the templates while serving pages, and
others turn each template into a JavaScript function at build time. Both render the same
HTML, but they differ in when the work is done, and in what you ship.

I don't think one is better than the other in general:

- A runtime is one engine for every model. You can change the model without building
  anything. Its kernels also have years of tuning behind them, including the ones for
  WebGPU.
- A compiler needs a build for each model. On the other hand, the output has only the
  kernels that the model uses, and the build can find mistakes before anything runs.

The rest of this post is mostly about that last point.

## Shapes as types

numpy, the array library of Python, is dynamic in the same way as JavaScript: it checks
shapes when a line runs. If you multiply a 5 × 768 matrix by another 5 × 768 matrix, you
get a `ValueError`, because the inner sizes have to match in a matrix multiplication. This
is the good case, since the error tells you what is wrong.

numpy also has _broadcasting_, which stretches a smaller array to fit a larger one:

```python
x = np.ones((5, 1))
y = np.ones(5)
(x + y).shape   # (5, 5)
```

If you wanted to add `y` to the rows of `x`, you expected 5 numbers. You got 25, and no
error. That said, broadcasting is a useful feature. With it, you can add a bias vector to
every row without writing a loop. It is the flexibility of a dynamic library, much like
`"1" + 1` in JavaScript.

Loam gives each axis a name, and puts the names in the type. The hidden states above are a
`Tensor<f32, [Batch, Seq, Embed]>`: the numbers are `f32`, there are three axes, and you
can see which is which. This is the kernel for matrix multiplication, simplified (the real
one also accepts any number of leading axes):

```wado
fn matmul<M, K, N>(a: &Tensor<f32, [M, K]>, b: &Tensor<f32, [K, N]>) -> Tensor<f32, [M, N]>
```

You can read it like a generic function in TypeScript. `K` is in both inputs, so both must
have the same axis there. It is not in the result, because the multiplication consumes it:

- `[Seq, Embed]` times `[Embed, Inner]` is `[Seq, Inner]`.
- `[Seq, Embed]` times `[Inner, Embed]` doesn't compile, because `K` would have to be both
  `Embed` and `Inner`. It is the same kind of error as passing a `string` where a `number`
  is expected.

## What does Loam generate?

The ONNX file only says `[50257, 768]`. It doesn't say which axis is the vocabulary. So the
`use` that runs Loam names the axes, with a pattern for each group of weights:

```wado
use gpt2 from "./gpt2.onnxtext" with {
    generator: {
        module: "../../src/generator.wado", // Loam
        inputs: ["./gpt2-header.safetensors"],
        options: {
            layout: [
                { pattern: "transformer.wte.weight", axes: ["Vocab", "Embed"] },
                { pattern: "*mlp.c_fc.weight", axes: ["Embed", "Inner"] },
                // …
            ],
        },
    },
};
```

With these names, Loam generates this function for the whole model:

```wado
pub fn forward(
    input_ids: &Tensor<i64, [Batch, Seq]>,
    attention_mask: &Tensor<i64, [Batch, Seq]>,
    weights: &Weights,
) -> Tensor<f32, [Batch, Seq, Vocab]>
```

It takes token ids, and returns a score for each token in the vocabulary at every
position. `attention_mask` says which tokens are real, and the page passes all ones.

The body has one line for each step that is left after the build, and you can follow it with
the diagram above. The names come from the names of the steps in the ONNX graph. For
example, this is "add a row for each position":

```wado
let _transformer_Add_output_0 = zip(
    &_transformer_wte_Gather_output_0,
    &_transformer_wpe_Gather_output_0,
    |x, y| x + y,
);
```

Most steps are calls to functions like `matmul`, whose signature says how the axes relate,
so the Wado compiler checks them. A few, such as reshaping, can't say that in a signature.
For those, the compiler trusts the axis names that Loam worked out.

The code that calls the model uses the same names. It writes `gpt2::Vocab::EXTENT` instead
of `50257`, so it can't disagree with the model about the size of the vocabulary.

## Most of the graph disappears at build time

I wrote above that many steps only compute shapes. Loam runs those during the build. Once
it knows that the embedding is 768 wide, "take the width and divide it by 12" is just 64,
and the step is gone. Three out of four steps disappear this way: of the 3,095, about 750
are left in the generated Wado.

The one size the build can't know is the length of the prompt. Loam keeps it as a name,
`sequence_length`, through every step that uses it. Sometimes a step needs something to be
true of it that the build can't prove. For example, the mask of the attention has 1,024
rows, so cutting it to the length of the prompt only works if `sequence_length` is at most
1,024. Loam turns each of these conditions into a check at the top of `forward`:

```wado
refuse(unmet(
    -dim_sequence_length + 1024,
    "/transformer/h.0/attn/Slice_3_output_0 = Slice: sequence_length must be at most 1024",
));
```

`unmet` fails when the number is negative, that is, when the prompt is longer than 1,024
tokens. The message has the name of the step that needs the condition. `forward` begins
with five of these checks for GPT-2, and they all run before the first kernel.

Loam also checks the checkpoint against the graph, twice:

- At build time, it reads only the header of the safetensors file, and checks the shape of
  every tensor against the graph.
- At load time, the generated loader checks the bytes it is given, because they may come
  from a different file.

If something doesn't match, the error has the name of the tensor and the axis. This one is
from Loam's tests on a small GPT-2:

```text
transformer.wte.weight: axis Embed is 64 in the checkpoint and 32 in the graph
```

By the way, Loam runs in a sandbox. It is a generator for _Kiln_, which is how Wado runs
code at build time. Kiln runs every generator as Wasm, and a generator can't access your
files or the network, except for the inputs that the `use` names. In most ecosystems, a
build script has all of your permissions. I think the difference matters when the input is
a model file from the internet.

## How does it run in the browser?

Loam's GPT-2 example is a small library. It has the tokenizer, and a `Model` that loads a
checkpoint and picks the next token. The page wraps it in about 50 lines of Wado, which
export the functions that the worker calls:

```wado
export fn load(checkpoint: ByteList) -> Result<(), String> { … }
export fn encode(text: String) -> List<i32> { … }
export fn next_token(ids: List<i32>) -> i32 { … }
```

`load` takes bytes, not the path of a file. So the same library works on the command line,
where the program reads the file from the disk, and in the page, where the worker downloads
it.

The worker does the rest, outside the main thread:

1. It converts the Wasm component into an ES module with
   [jco](https://github.com/bytecodealliance/jco), in the browser.
2. At the same time, it downloads `model.safetensors` from Hugging Face with a progress bar,
   and checks its SHA-256 with `crypto.subtle`.
3. It converts the file to the layout that the graph expects, with a plain JavaScript
   function. There are two differences. Hugging Face's names don't have the `transformer.`
   prefix that the graph has. And Hugging Face computes the scores from the token table
   itself, while the graph wants a copy of it with the rows and columns swapped.
4. It passes the bytes to `load`, and then runs the loop I showed at the beginning.

## Are the numbers right?

A model that computes wrong numbers still returns numbers, so we compare Loam's answers with
onnxruntime's. Every operator that Loam supports has small test models, and each is compiled
with Loam, run, and compared. We run ONNX's own test models too, which come with their
expected outputs. And GPT-2, compiled with Loam, picks the same tokens as onnxruntime for the
same prompt.

## What is still missing?

The demo shows that the design works on a real model. It doesn't show speed:

- It runs only on the CPU.
- It has no _KV cache_ yet. To write the 9th token, the model computes tokens 1 to 8 from the
  beginning, though it already did most of that for the 8th. So it gets slower as the text
  gets longer, and you will notice it.
- It downloads 548 MB and needs a few GB of memory. It also needs Chrome or Chromium 137+, for
  JavaScript Promise Integration (JSPI).

The CPU backend is there to get the answers right. Speed is for the WebGPU backend, and we will
measure it then.

This is what we plan to do next:

- **A KV cache.** GPT-2's graph already returns what its attention computed for each token. ONNX
  exports a second graph that takes this back, so each step computes only the new token.
- **WebGPU.** This is a second backend, which runs the kernels on the GPU.
- **int4 weights.** They have 4 bits per weight instead of 32, so the download becomes close to
  an eighth of today's.
- **More models.** Loam will know the axis names of common model families, such as Llama, so you
  won't have to list them in the `use`.

## Summary

Loam compiles an ONNX model into Wado source code. The axes of the tensors are in the types, so
the build finds many mistakes that you would otherwise find at run time, or never. GPT-2 runs in
the browser this way. It is slow for now, but its answers are right.

You can try [the demo](https://wado-lang.org/gpt2/). The source is in
[`package-loam`](https://github.com/wado-lang/wado/tree/main/package-loam), and the design is in
[WEP: Loam](https://github.com/wado-lang/wado/blob/main/docs/wep-2026-09-20-loam.md).
