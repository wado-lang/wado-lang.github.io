---json
{
    "title": "Checking the Oracle: Building a Language When LLMs Make the Root of Trust",
    "date": "2026-12-19",
    "author": "FUJI Goro",
    "description": "Anthropic's Rattle verifies programs down to the bytes, on proofs only an LLM vendor can mass-produce. Does that make vendors the only ones who can build a trustworthy language implementation? Wado's answer, a year in: no, and here is what a small project can do instead.",
    "tags": [],
    "index": true
}
---

I started Wado about a year ago, aiming at "a programming language for the age
of agentic coding". It is 100% agentic coding: the compiler and the standard
library are written by Anthropic's LLMs. The compiler is now about half a
million lines, and there is another half million lines of code written in Wado.
Recently I started using [Windrow](https://github.com/wado-lang/windrow), a
tool written in Wado, at my day job.

Then Anthropic published [Rattle](https://github.com/anthropics/rattle), and
reading it left me uneasy. Are we heading for a world where only LLM vendors
build language implementations? Where only a vendor's implementation counts as
safe and trustworthy?

After thinking it through, in a long argument with Claude, I ended up somewhere
else: not necessarily. This post is that argument.

## What Rattle shows

Rattle is a Rust-like language with dependent types. Its README states the goal:

> Rattle enables end-to-end verification of general-purpose programs, all the
> way down to their executable's bytes running on the target processor.

A function carries `requires` / `ensures` contracts. They are written in AnTT,
Anthropic's own type theory and proof assistant, and become proof obligations
over MIR, an intermediate representation with a formal semantics. From MIR down
to an x86-64 Linux executable, each backend is proved to preserve meaning.
Underneath sits a formal model of x86 processors and Linux processes. The demos
include a verified zlib, a ray tracer, and a port of Mathlib to AnTT with over
230,000 theorems.

A verified compiler is not new. CompCert, seL4 and CakeML were all built by
research groups before LLMs. What is new is the scale and the speed, and what
carries them is an LLM trained to write proofs. On the same capability, in
November 2026 the Anthropic mathematician Levent Alpöge announced that he and
Claude had proved the Riemann hypothesis and its extension to L-functions, the
generalized Riemann hypothesis (GRH). The Lean formalization was reported at
about 17 million lines when announced. Review by independent experts is still
under way, but several reports say the formal proof passed Lean's kernel.
Rattle's AnTT demos include a GRH proof based on it.

A formal model of x86, a port of Mathlib, a 17-million-line proof. The only
ones who can produce these at this rate are those who trained an LLM to work a
proof system: the LLM vendors.

A picture of the future follows from that. A verified compiler, built by an LLM
vendor at enormous cost, becomes the foundation, and every toolchain is built
on top of it.

## What "root of trust" means here

A definition first. The root of trust is **the part that cannot be checked, so
it can only be believed**. In security terms it is the TCB, the trusted
computing base.

A proof is not part of the root, because it can be checked. Anyone can run
Lean's kernel over a 17-million-line proof on their own machine. A proof
assistant is designed so that however large the system is, the kernel that does
the checking is a small part of it, and that part is all you have to believe.
This is called the de Bruijn criterion. Since what comes out can be checked,
nobody has to believe whoever wrote the proof.

There is an asymmetry here. A proof is expensive to make and cheap to check.
The vendor's enormous investment is needed only on the making side, and
checking is open to everyone. Once published, a proof is also a public good:
a third party can rewrite it shorter, and a much shorter rewrite of the
Alpöge–Claude proof has reportedly been published already.

The root is what remains after checking.

- **The checker.** That the kernel is correct.
- **The model.** That the formal model of x86 and Linux matches the real
  machine.
- **The statement.** That what the theorem says is what we meant.

Now the premise of this post. When proofs are mass-produced, the statements
they prove and the models under them grow at the same rate. **From here on, LLM
vendors mass-produce the part that can only be believed.** I take that future
as given. So is a trustworthy language implementation also something only an
LLM vendor can build? That was the unease I started with.

## What cannot be checked remains

Rattle's
[threat model](https://github.com/anthropics/rattle/blob/main/rattle/docs/THREAT_MODEL.md)
is candid, and lists its own root.

> We trust AnTT's kernel, elaborator and cache, along with our interface to
> them. Its kernel and elaborator are new, and no person has read the kernel
> line by line.

The front end, from source to MIR, is trusted too, and the document goes as far
as saying it "silently miscompiles some programs". The x86 and Linux models are
"tested ... but not proven to match real systems".

For a research preview that is an entirely fair state to be in. The shape is
still worth noticing. What stands behind the GRH proof is Lean's kernel, built
outside the vendor. In Rattle, the proofs, the checker and the model all sit
inside one vendor. When the same party also builds the checker, the advantage
of not having to believe the author is gone.

The checker and the model can at least be examined once outside eyes get to
them. The statement is the deeper problem. A kernel checks that a proof leads
to its statement, and no further. Whether the statement matches the intent is
something a human decides by reading it. But statements grow as fast as
proofs do, and what there is to read goes beyond what a human can take in.
Rattle's own threat model gives examples of contracts that invite a misreading.

Something that cannot be checked, cannot be confirmed by reading, and is
accepted on the word of whoever issued it: call that an **oracle**. At some
point a specification written by an LLM will contain fewer mistakes than one
written by human experts. From then on, accepting the oracle is not laziness.
It is the rational choice.

## Trust by understanding was always the exception

None of this is a new problem.

In "Reflections on Trusting Trust" (1984), Ken Thompson showed that a trap
planted in a compiler cannot be found by reading source, however much of it you
read. His moral: "You can't trust code that you did not totally create
yourself." We then spent forty years living on CPUs, compilers and operating
systems that nobody has read in full. What we trusted was institutions and
reputation.

The practical answer to Thompson's problem was David A. Wheeler's diverse
double-compiling: put the compiler through another compiler that was built
independently, and compare the results. Nobody has to understand the inside of
either one. All it needs is **that the two are independent**.

What has changed is that the oracle is now an LLM where it used to be a
community of human experts, and that the volume has gone well past what humans
can read. The shape of the answer has not changed: trust by comparing
independent things, in place of trust by understanding.

## The dividing line is structure, not capability

Science deserves trust not because any one person understands all of it, but
because independent parties are set up to refute each other.

- When several independent parties check and refute each other's output, that
  is **science**.
- When a single party both produces and checks, that is a **priesthood**.

With the very same LLM capability, the first is grounds for optimism and the
second for pessimism. The difference is whether there is a path by which a
mistake gets found. That humans stop being able to read it all is unavoidable.
Whether things that cannot be read keep watching each other is still a choice
humans make.

Independence is not a head count, though. Three LLMs trained on much the same
data make correlated mistakes. What counts as independent is things made in
different ways: code an LLM wrote and the text of an RFC, a compiler and a
proof kernel, one organization's implementation and another's.

## How Wado checks its oracle

A confession first: I have read almost none of the Wado compiler's source,
which is Rust. I do read a fair amount of the code written in Wado, the
standard library and the packages, but not the compiler. "Humans stop being
able to read it" is a description of my own desk. The Wado compiler is already
an oracle to me.

So what do I rely on? Three things.

### 1. Fence the damage with capabilities

A compiler written by an LLM has bugs, as one written by humans does. So the
first decision is not how to have no bugs. It is what happens when one fires.

Wado emits Wasm (Wasm 3.0, GC included). A Wasm module is validated before it
runs, and it runs inside a sandbox. Wasm itself has no undefined behavior. So
however wrong the code the Wado compiler emits, it surfaces as a wrong value or
a trap. It cannot corrupt memory outside the sandbox, and it cannot be made to
execute arbitrary code.

The same holds when the author's promise turns out to be false. The `Vec`
example in Rattle's README drops a bounds check by having the caller prove
`requires { index < length self.now }`. Wado has a counterpart:

```wado
for let i of 0..<xs.len() {
    sum += unchecked xs[i];   // the loop bound keeps i in range
}
```

`unchecked` declares that the caller keeps the contract, and skips the check.
There is no proof, so the declaration may be false. Even then, on a GC array
the access ends in Wasm's own bounds check and traps. On an array in linear
memory, a false `unchecked` can corrupt the program's own data, and still
nothing leaves the sandbox.

I don't want to oversell what a sandbox prevents. Returning a wrong value
inside the sandbox is enough to ruin a service when the value is a payment
amount or an authorization decision. Having no undefined behavior does not
prevent that kind of bug. What it does give is that **the damage stays within
the capabilities granted to that component**. A Wasm component can use only the
capabilities handed to it. The runtime enforces this, so a wrong compiler
cannot break it. Which capabilities to hand over is a human decision, and a
Wado function writes the effects it uses in its type, so the signature says
which ones it needs. Wrong code can do what its granted capabilities allow, and
nothing more.

### 2. Keep independent paths of checking

As far as possible, what Wado stands on is outside the vendor and made in a
different way.

**The runtime.** The root of Wado's safety is the Wasm specification, held by a
standards body, and the runtimes that implement it. The future pictured above,
one foundation that takes on native code generation with every language on top,
already exists in the Wasm world. The difference is who carries it: not a
single vendor, but a standards body and several runtime implementations. Every
language rides the same runtimes, so the cost of getting native code generation
right is shared across all of them. The Wasm that Wado emits is tested on
wasmtime and on V8.

**Test oracles.** Wado's development rules say that another implementation's
code is never a source, but that an implementation may be run as a black-box
oracle. Much of what the standard library and the packages implement has
another implementation of the same specification, so the two are given the same
input and their results compared. This is where it matters that the Wado
language has no undefined behavior: every program has exactly one defined
meaning. So when a comparison shows a difference, it is a real bug in one of
the two. There is no "it's undefined, so both are right" to hide behind.

The word is doing two jobs in this post, and they are opposites. A test oracle
is what an answer gets checked against. The oracle of the title is an answer
that cannot be checked.

**Proof.** A comparison only speaks for the inputs that were run. Fuzzing stays
a probabilistic check however long it runs: coverage counts branches, and bugs
live in combinations of values. So the one spot where it is worth the most gets
a proof. In Wado that is `core:zlib`, and zlib was not picked by chance.

- A decompressor interprets untrusted input, and has historically been a source
  of vulnerabilities.
- RFC 1950 to 1952 are a rigorous specification from outside.
- It is a pure function, and its theorem fits on one line.

`wado lean` translates the actual Wado source to Lean. On that translation it
is proved that decoding what `compress` wrote gives back the input, for zlib,
gzip and raw deflate, down to the allocator the Wasm build uses. The checker is
Lean's kernel, built outside the vendor. The decoder that serves as the
standard is not a port of zlib: it is written in Lean from the text of the
RFCs, citing the sentence each definition follows. Code an LLM wrote is held
between an RFC and a kernel, two things made in different ways.

The sandbox already takes care of memory safety, so the proof can concentrate
on functional correctness. Proof effort is scarce, and this is a choice of
where to spend it.

### 3. Humans read the questions

What I read in place of the compiler's source is the language specification,
the test fixtures, and code written in Wado. Each of them says, from Wado's
side, what the language was supposed to do, and each is of a size a human can
take in. I don't read the compiler. I read what it is given and what it must
give back.

The proofs work the same way. `lean/REVIEW.md` opens like this:

> Lean's kernel checks every proof here, so a proof that builds is correct.
> What the kernel cannot check is whether a theorem says what we wanted. Review
> the statements, not the proofs.

Nobody reads the proofs. Only the statements get read. A table transcribed from
an RFC comes with a theorem restating what the RFC says about that table, so a
transcription error breaks the build.

The third part of the root, that the statement matches the intent, is the work
that stays with humans to the end. Left alone, statements too grow past what
anyone can read, but the size of a statement has nothing to do with the size of
its proof. The Riemann hypothesis takes a few lines to state, and its proof was
17 million lines. The zlib theorem is one line. Even when neither the
implementation nor the proof can be read, the question can be chosen so that
its statement stays within what a human can take in. Put the other way round:
the day the questions are also written by an LLM and nobody reads them is the
day the checking really ends.

## The contradictions that remain

Three contradictions are still standing after all that.

**Wado is written by a single vendor's LLM.** An implementation meant to be
trustworthy is being written by an author whose trustworthiness is unknown. And
while arguing against a single oracle, the practice leans on exactly one. The
compiler and `wado lean`, which translates it to Lean, come from the same
author. The translator is trusted, in the same position as Rattle's front end.
There is only one implementation of the Wado language, so the compiler itself
has nothing to be compared against. What holds it up is end-to-end tests.

**The capability is rented.** A published proof is a public good, but the
ability to write one is something you keep paying to borrow. If a vendor
changes its price or its terms, can a codebase nobody has read be maintained?
I have no answer to that. All I can say is that if the specification, the
fixtures and the statements of the proofs survive at a size humans can take
in, another author should be able to pick it up. That too is part of the
experiment.

**The runtime is trusted.** A bug in wasmtime's code generation could break the
sandbox.

On the third, Rattle and Wado can complement each other. If a Rattle-style
verified backend verified the Wasm runtime itself, then "a Wado program cannot
break the sandbox" would hold down to the native bytes, without proving a
single line of the Wado compiler. Only the runtime bears the cost of the proof,
and every language above it benefits. That seems to me the best use of a
vendor's capacity to mass-produce proofs.

## A note from the oracle's side

Part of the argument in this post came out of a conversation with Claude. At
one point in it, Claude said something like this:

> I am myself on the side of the "oracle" a vendor provides. My argument about
> the conditions under which optimism is warranted should also be taken with a
> discount.

An oracle saying "discount what I say". It made a good punchline, and that
sentence cannot be checked either.

Whether to believe an oracle or doubt it is no longer something human
understanding can settle. The oracle itself cannot be checked. What can be
checked is everything around it, and there are three things humans can do.
Arrange that when the oracle is wrong, the damage stays within the capabilities
that were granted. Arrange that the oracle can be compared against something
made in a different way. And write down what was asked of the oracle, in human
words, at a size a human can take in.

So, to the unease this post started with. The part that can only be believed
will be mass-produced by LLM vendors. Building a trustworthy language
implementation is still not theirs alone, because none of those three things
takes the resources to mass-produce proofs. Wado is the experiment that tests
this, and a year in, it is still running.

## References

- [anthropics/rattle](https://github.com/anthropics/rattle) and its
  [THREAT_MODEL.md](https://github.com/anthropics/rattle/blob/main/rattle/docs/THREAT_MODEL.md)
- Ken Thompson,
  ["Reflections on Trusting Trust"](https://dl.acm.org/doi/10.1145/358198.358210),
  Communications of the ACM, Vol. 27, No. 8, August 1984
- David A. Wheeler,
  ["Fully Countering Trusting Trust through Diverse Double-Compiling"](https://dwheeler.com/trusting-trust/),
  PhD dissertation, 2009
- [Alpöge/Claude proof of the Generalized Riemann Hypothesis](https://www.math.uwaterloo.ca/~mrubinst/alpoge_claude_grh/)
- [Science: AI may have solved math's greatest mystery. Can humans understand the answer?](https://www.science.org/content/article/ai-may-have-solved-math-s-greatest-mystery-can-humans-understand-answer)
- [phys.org: Anthropic researcher says he and Claude proved the Riemann hypothesis](https://phys.org/news/2026-11-anthropic-claude-math-greatest-riddle.html)
- [wado-lang/wado](https://github.com/wado-lang/wado)'s `lean/`
  ([README](https://github.com/wado-lang/wado/blob/main/lean/README.md),
  [REVIEW.md](https://github.com/wado-lang/wado/blob/main/lean/REVIEW.md))
- The Japanese original of this post:
  [神託を検算する](https://gfx.hatenablog.com/entry/2026/12/19/224758)
