---json
{
    "title": "Checking the Oracle: Building a Language When LLMs Make the Root of Trust",
    "date": "2026-12-19",
    "author": "FUJI Goro",
    "description": "Anthropic's Rattle verifies programs down to the bytes of the executable, with proofs that only an LLM vendor can produce in quantity. Will LLM vendors be the only ones who can build a trustworthy language implementation? I don't think so, and this post explains why.",
    "tags": [],
    "index": true
}
---

I started building Wado about a year ago, as "a programming language for the age of
agentic coding". [It is 100% agentic coding](/blog/agentic-coding.html): Anthropic's LLMs
write both the compiler and the standard library. The compiler is now about half a million
lines, and there is about as much code written in Wado. Recently I also started to use
[Windrow](https://github.com/wado-lang/windrow), a tool written in Wado, at work.

Then Anthropic published [Rattle](https://github.com/anthropics/rattle), and it made me
think. Will LLM vendors be the only ones who build language implementations from now on? Will
their implementations be the only ones that are safe and trustworthy?

I discussed this with Claude, and came to the conclusion that it isn't necessarily so. This
post is about how I got there. In the first half, I look at Rattle and at what we have to
trust. In the second half, I explain what we do in Wado, and what is still unsolved.

## What did Rattle show?

Rattle is a language similar to Rust, with dependent types. Its README says:

> Rattle enables end-to-end verification of general-purpose programs, all the
> way down to their executable's bytes running on the target processor.

A function has contracts, `requires` and `ensures`. You write them in AnTT, a type theory and
proof assistant made by Anthropic, and they become proof obligations on MIR, an intermediate
representation with a formal semantics. The backends that translate MIR to an x86-64 Linux
executable are proved to preserve its meaning. Below them, there is a formal model of x86
processors and Linux processes. The demos include a verified zlib, a ray tracer, and a port of
Mathlib to AnTT with more than 230,000 theorems.

Verified compilers themselves are not new. Research groups built CompCert, seL4 and CakeML
before LLMs. What is new is the scale and the speed, and behind them is an LLM trained to write
proofs.

There is another result of the same ability. In November 2026, Levent Alpöge, a mathematician at
Anthropic, announced a proof, made together with Claude, of the Riemann hypothesis and of its
extension to L-functions, the generalized Riemann hypothesis (GRH). The formal proof in Lean was
reported to be about 17 million lines at the time. The review by independent experts is still
going on, but several reports say that the proof passed Lean's kernel. One of Rattle's AnTT demos
is a proof of GRH based on it.

To produce a formal model of x86, a port of Mathlib and a proof of 17 million lines at this speed,
you have to train an LLM to use a proof system. In other words, only the LLM vendors can do it.

From this, you can imagine one future. An LLM vendor spends an enormous amount of resources on a
verified compiler. It becomes the foundation, and every toolchain is built on it.

## So what is the root of trust?

Let me define the term first. The root of trust is **the part that you can't check, so you can
only believe it**. In security, it is called the TCB, the trusted computing base.

A proof is not a part of the root, because you can check it. Even if a proof is 17 million lines,
anyone can run Lean's kernel on it on their own machine. A proof assistant may be huge, but the
kernel that does the checking is a small part of it, and it is designed so that you only have to
believe that part. This is called the de Bruijn criterion. In other words, you can check the
result, so you don't have to believe the author.

Proofs are expensive to make, but cheap to check. The enormous investment is needed only to make
them, and anyone can do the checking. A published proof is also a public good, which a third party
can rewrite to be shorter. In fact, a much shorter version of the proof by Alpöge and Claude is
reported to be public already.

The root is what is left after the checking:

- **The checker**: the kernel is correct.
- **The model**: the formal model of x86 and Linux matches the real machine.
- **The statement**: what the theorem says is what we meant.

This post has one premise. When proofs are mass-produced, the statements they prove and the models
under them grow at the same speed. So **LLM vendors will mass-produce the part that we can only
believe**. I think this future is already obvious. Then, will LLM vendors be the only ones who can
build a trustworthy language implementation? That was my worry.

## What we can't check

Rattle's
[threat model](https://github.com/anthropics/rattle/blob/main/rattle/docs/THREAT_MODEL.md) is
candid, and lists its own root:

> We trust AnTT's kernel, elaborator and cache, along with our interface to
> them. Its kernel and elaborator are new, and no person has read the kernel
> line by line.

It also trusts the front end, which translates the source to MIR, and says that it "silently
miscompiles some programs". The models of x86 and Linux are "tested ... but not proven to match
real systems".

For a research preview, this is completely legitimate. Still, the structure is worth a look. The
proof of GRH relies on Lean's kernel, which was made outside the vendor. In Rattle, the proofs, the
checker and the models are all inside one vendor. If the same party makes the checker as well, you
no longer have the advantage that you don't have to believe the author.

That said, people outside the vendor can still examine the checker and the models. The statement is
a deeper problem. A kernel can only check that a proof leads to its statement. Whether the statement
matches the intent is something that a human has to read and judge. But statements grow as fast as
proofs, and there will be more than humans can read. Rattle's threat model itself has examples of
contracts that are easy to misread.

In this post, I call such a thing an **oracle**: something that you can't check and can't confirm by
reading, but accept because you believe whoever gave it to you. At some point, a specification
written by an LLM will probably have fewer mistakes than one written by human experts. Then
accepting an oracle isn't laziness, but a rational choice.

## We rarely trusted by understanding

This is not a new problem.

In "Reflections on Trusting Trust" (1984), Ken Thompson showed that you can't find a trap planted in
a compiler, however much of the source you read. The conclusion was: "You can't trust code that you
did not totally create yourself." Even so, we have lived for 40 years on CPUs, compilers and
operating systems that nobody has read in full. What we trusted was institutions and reputation.

David A. Wheeler's diverse double-compiling is a practical answer to Thompson's problem. You compile
the compiler with another compiler that was made independently, and compare the results. You don't
need to understand what is inside either of them. You only need **the two to be independent**.

Two things have changed since then. The oracle used to be a community of human experts, and now it is
an LLM. And there is far more than humans can read. But I think the answer is still the same: instead
of understanding a thing, we compare it with something independent.

## Structure matters more than capability

We can trust science, but not because one person understands all of it. We can trust it because
independent parties try to refute each other.

- When several independent parties check and refute each other's output, that is **science**.
- When a single party both produces and checks, that is a **priesthood**.

Even with the very same LLMs, we can be optimistic about the first, and should be pessimistic about
the second. The difference is whether there is a way to find a mistake.

We can't avoid a future where humans can't read everything. Still, humans can choose a structure where
independent things check each other, even if we can't read them.

However, more parties don't always mean more independence. If you ask three LLMs trained on similar
data, their mistakes are correlated. Independent things are things made in different ways: code written
by an LLM and the text of an RFC, a compiler and the kernel of a proof assistant, or the
implementations of two organizations.

## How do we check the oracle in Wado?

I have to admit that I have hardly read the source of the Wado compiler, which is in Rust. I do read a
good part of the code written in Wado, that is, the standard library and the packages, but not the
compiler. So when I say that humans won't be able to read it all, I am talking about myself. The Wado
compiler is already an oracle to me.

So what do I rely on? There are three things.

### 1. Limit the damage with capabilities

A compiler written by an LLM always has bugs, and so does one written by humans. So we first decide
what happens when there is a bug, rather than how to have none.

Wado compiles to Wasm (Wasm 3.0, with GC). A Wasm module is validated before it runs, and it runs in a
sandbox. Wasm itself has no undefined behavior. So however wrong the output of the Wado compiler is,
you see it as a wrong value or a trap. It can't corrupt memory outside the sandbox, and it can't be
used to run arbitrary code.

The same is true when the programmer's promise is false. The `Vec` example in Rattle's README makes the
caller prove `requires { index < length self.now }`, and removes the bounds check. Wado has something
similar:

```wado
for let i of 0..<xs.len() {
    sum += vouched xs[i];   // the loop bound keeps i in range
}
```

`vouched` declares that the caller keeps the contract, and skips the check. There is no proof, so the
declaration may be false. Even then, an array on the GC heap is still protected by Wasm's own bounds
check, and the access traps. For an array in linear memory, a false `vouched` can corrupt the program's
own data, but nothing outside the sandbox.

I don't want to overstate what a sandbox prevents. If a wrong value is the amount of a payment, or the
result of an authorization check, it can ruin a service without ever leaving the sandbox. Having no
undefined behavior doesn't prevent such bugs.

What I can say is that **the damage stays within the capabilities you gave to the component**. A Wasm
component can use only the capabilities passed to it. The runtime enforces this, so a mistake in the
compiler can't break it. Humans decide which capabilities to pass. And since a Wado function has its
effects in its type, you can see which ones it needs from its signature.

### 2. Check in independent ways

As far as possible, what Wado relies on is outside the vendor, and made in a different way.

**Runtimes.** The root of Wado's safety is the Wasm specification, which a standards body owns, and the
runtimes that implement it. I described a future where one foundation takes care of generating native
code, and every language is built on it. In the Wasm world, this is already the case. The difference is
that the foundation is a standards body and several runtimes, not a single vendor. Every language uses
the same runtimes, so they all share the cost of generating native code correctly. We test the Wasm that
Wado generates on wasmtime and V8.

**Test oracles.** Wado's development rules say that the code of another implementation is never a source,
but that you may run it as a black-box oracle. For most of what the standard library and the packages
implement, there is another implementation of the same specification. So we give both the same input and
compare the results. It helps here that Wado, the language, has no undefined behavior. Every program has
exactly one defined meaning, so if the results differ, there is a real bug in one of the two. Nobody can
say "it's undefined, so both are right".

By the way, the two oracles in this post are opposites. A test oracle is something you check an answer
against. The oracle in the title is an answer that you can't check.

**Proofs.** A comparison only tells you about the inputs you ran. However long you run a fuzzer, it is
still a probabilistic check. Coverage counts branches, but bugs are in the combinations of values. So we
use proofs where they are worth the most, which in Wado is the compression library, `core:deflate`. There
are reasons for this choice:

- Decompression interprets untrusted input, and has been a source of vulnerabilities for a long time.
- There is a rigorous specification from outside, RFC 1950 to 1952.
- It is a pure function, and you can write its theorem in one line.

`wado lean` translates the actual Wado source to Lean. We have proved on the translation that if you
decode what `compress` wrote, you get the input back. This covers zlib, gzip and raw deflate, and even the
allocator that the Wasm build uses. What checks the proof is Lean's kernel, made outside the vendor. The
decoder that the theorem is judged by is not a port of zlib. It is written in Lean from the text of the
RFCs, with the sentence it follows quoted for each definition. In other words, code written by an LLM is
checked against an RFC and by a kernel, two things that were made in different ways.

The sandbox already takes care of memory safety, so the proof only has to cover functional correctness. We
can't prove everything, and this is where we chose to spend the effort.

### 3. Humans read the questions

Instead of the source of the compiler, I read the language specification, the test fixtures, and code
written in Wado. They all say what we wanted the language to do, and they are small enough for a human to
understand. In other words, I read what the compiler takes and what it should return, not the compiler.

It is the same with proofs. `lean/REVIEW.md` begins like this:

> Lean's kernel checks every proof here, so a proof that builds is correct.
> What the kernel cannot check is whether a theorem says what we wanted. Review
> the statements, not the proofs.

We don't read the proofs, only the statements. When we copy a table from an RFC, we add a theorem that
restates what the RFC says about the table, so a mistake in copying breaks the build.

The third part of the root was that the statement matches the intent. I think this work stays with humans
to the end. If we do nothing, there will be too many statements to read as well. But the size of a
statement has nothing to do with the size of its proof. You can state the Riemann hypothesis in a few
lines, and its proof was 17 million lines. Our theorem about compression is also one line. So even when we
can't read the implementation or the proof, we can choose questions whose statements are small enough for
a human. On the other hand, if we let an LLM write the questions too and stop reading them, there is no
checking anymore.

## What is still unsolved?

There are three contradictions that I haven't solved.

**A single vendor's LLM writes Wado.** I want a trustworthy implementation, and the author is one that I
don't know I can trust. I also say that we shouldn't rely on a single oracle, but in practice I rely on
one. The same author wrote both the compiler and `wado lean`, which translates Wado to Lean. We trust that
translator without a proof, just as Rattle trusts its front end. There is only one implementation of Wado,
so there is nothing to compare the compiler with. What supports it is the end-to-end tests.

**The ability is rented.** A published proof is a public good, but you have to keep paying for the ability
to write one. If the vendor changes the price or the terms, can we maintain a codebase that nobody has
read? I don't have an answer. All I can say is that another author should be able to take over, as long as
the specification, the fixtures and the statements of the proofs are small enough for humans to
understand. This is also a part of the experiment.

**We trust the runtime.** If there is a bug in the code generation of wasmtime, the sandbox can break.

For the third one, I think Rattle and Wado can complement each other. Suppose that the Wasm runtime itself
is verified with a backend like Rattle's. Then "a Wado program can't break the sandbox" is guaranteed down
to the native bytes, without proving anything about the Wado compiler. Only the runtime pays the cost of
the proof, and every language on it benefits. I think that is the best use of a vendor's ability to
mass-produce proofs.

## Summary

Some of the ideas in this post came from my discussion with Claude. On the way, Claude said something like
this:

> I am myself on the side of the "oracle" that a vendor provides. I think it is
> healthy to take my argument about when we can be optimistic with a grain of
> salt, too.

The oracle itself says "take what I say with a grain of salt". It made a good punchline, but I can't
check that, either.

Human understanding can no longer decide whether to believe an oracle. We can't check the oracle itself,
but we can check what is around it. There are three things that humans can do:

- Limit the damage to the capabilities we gave, for when the oracle is wrong.
- Keep the oracle comparable with something made in a different way.
- Write down what we asked the oracle, in human words, and small enough for a human to understand.

So this is my answer to the worry at the beginning. LLM vendors will probably mass-produce the part that we
can only believe. Still, I don't think that they are the only ones who can build a trustworthy language
implementation, because you can do these three things without the resources to mass-produce proofs. Wado is
an experiment to find out, and after a year, it is still going on.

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
