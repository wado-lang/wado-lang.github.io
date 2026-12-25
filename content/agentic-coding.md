---json
{
    "title": "The Untrodden Path: Building a Language with Coding Agents",
    "date": "2026-07-16",
    "author": "FUJI Goro",
    "description": "In January 2026 I started building a programming language with 100% agentic coding. This post covers how the first six months and about 1,450 pull requests went, how the agents and I work together, and Gale, the largest program written in the language so far.",
    "tags": [],
    "index": true
}
---

I started building Wado in January 2026, and it is 100% agentic coding. Six months
and about 1,450 merged pull requests later, I still haven't written any of the
compiler myself. Coding agents wrote every line of it. I steered them from my
phone, in the gaps of a day with two small kids, and wrote only some sample
programs and a few tests.

The largest program written in Wado so far is Gale, a parser generator compatible
with ANTLR4. On the same SQLite grammar, the parser it generates runs about 80
times faster than ANTLR4's own in Java. The agents wrote Gale, too.

What still surprises me is that no model was ever trained on Wado, because the
language didn't exist before this year. The agents learned it on the spot, from the
compiler's error messages and from a specification we wrote as we went.

In the first half of this post, I look back at how the six months went. In the
second half, I explain how the agents and I work together, what is still unsolved,
and what Gale is. For the language itself, see [the first post](/blog/hello.html).

## Why did I start?

I love programming languages. I like writing in them, but I also like just looking
at them, and I read grammars for fun.

Programming is my day job, and languages were my hobby. Then the kids were born,
and I had no time even for the hobby. So early this year, half out of curiosity, I
opened a coding agent and tried to design my ideal language: something like Rust
but easier, as easy to reach for as TypeScript, and designed for Wasm from the
start rather than with Wasm as one of its targets.

I didn't expect anything to come of it. Three weeks later, I had a working
compiler.

I have built toy compilers by hand before, and this speed is not normal. We would
discuss the specification, such as whether an assignment copies or aliases, or how
effects appear in a signature. Then working code appeared, and there was more of it
every morning. Alone, it would have taken me a year. This took a few weeks of
subway rides and spare minutes. I thought that the future had arrived early.

## Was the code any good?

No, much of it was bad. This was the era of Opus 4.6, and some of the code was the
worst I have ever merged.

The model was not stupid. In a design discussion, it clearly knew more about
compilers than I do. Implementation was another matter. For example, I once asked
it to add a `len` method to arrays, and it hardcoded the string `"len"` in the code
generator. The test passed, but the trick was useless as soon as we wanted
`capacity`. In other words, a lot of the code passed its tests and was still
hopeless.

Still, I kept going, because it was fun to watch a language processor grow day by
day. I didn't know yet that most of the six months would go into cleaning up.

## Most of the work is refactoring

On January 30, in the fourth week, `codegen.rs` reached 15,579 lines. Everything
was in that file, and every change was slower than the last. I think this is where
many hobby projects end. In our case, we redesigned it, and since then the project
has repeated the same cycle: it grows, it gets stuck, and we redesign it.

The history of the compiler's intermediate representations (IRs) shows this well:

- **TIR** is a typed IR between the AST and the code generator. It was easy, and it
  was in by the second week.
- **WIR** is an IR close to Wasm, which keeps the code generator from writing raw
  Wasm directly. We merged the first attempt on February 13 and reverted it on
  February 14. Then we wrote a design document, and replaced the old path little by
  little from the inside. That one stayed.
- **NIR** came months later, and is for the optimizer. It started as a literal copy
  of TIR, and we then deleted every node the optimizer didn't need.

The hardest part of the project came after that, when we rebuilt the optimizer on
NIR around a _value graph_, with a rewrite engine driven by a worklist. It took one
session of about a week and 107 commits. For most of that week, I had no idea
whether it would pay off, so we didn't merge it until we were sure of the design.
It was harder than WIR, but it was worth it. The optimizer used to be a pile of
passes, and now I can reason about it.

Today, `codegen.rs` only coordinates the other parts and has no complex logic of its
own. Typing is in TIR, optimization is in NIR, and Wasm assembly is in WIR. Each
part can be tested separately, and is small enough to understand.

There are about 11,000 commits so far, and only a small fraction of them add a
feature. The rest are refactoring, fixes, optimization and documentation. If you
wonder what it is like to steer agents, I think that ratio is a good answer.

## How do I check what the agents did?

I can't read everything the agents write, so I need some other way to see what they
did. The best investment in this project was to make the compiler's output easy to
inspect and to diff, early on.

- **`wado dump`** prints the AST, TIR, NIR or WIR of any program. We added it on day
  8.
- **Golden files** hold the WIR of every test fixture as readable text, and are
  committed to git. We started them on day 11, and there are 1,332 of them now. When
  the compiler changes, the diff shows exactly how the generated code changed.

The agents and I talk over that diff. By the way, this is not a new idea: rustc has
similar tools, and so do most compilers. With agents, though, they matter more. An
agent may claim that a change is fine, but with the diff we can both look.

`wado test` is designed for agents as well, since they can't watch a progress bar.
It prints one line every five seconds, so the last two lines of the output are
enough to know the state:

```
45/57 files · 1077 tests, 0 failed · ETA ~9s
```

It also reports compiling, loading and testing as separate phases, so you can tell
whether the build broke or the behavior did. The numbers are interesting, too. The
1,559 assertions of the standard library run in 5 seconds of CPU time, while
compiling its 57 files takes 62 seconds. In other words, when we wait for tests, we
are mostly waiting for the compiler.

We also have thirteen _skills_, which are documents an agent loads for a particular
task: how to debug the optimizer, how to profile the generated Wasm, or what has to
be done before a pull request. We wrote them together, mostly right after something
went wrong.

As for the models, this is only my impression. Opus 4.7 felt the same as 4.6. Opus
4.8 is clearly smarter, but it writes too many comments. The project rule says
"Comments: don't write them", and we have 181 commits that trim comments anyway.
Fable 5 is good at finding code smells: if you ask it to look for them, it finds a
lot. So I use different models for different jobs.

## What is still a problem?

I do almost all of this in Claude Code on the web, from my phone. In a full month,
we merge between 190 and 279 pull requests, so it clearly works. That said, there
are two problems.

The first is that a cloud session is ephemeral. A container can restart at any time,
and then a forty-minute test run is lost, along with everything that wasn't
committed. This is not serious enough to be a blocker, as long as you commit early
and often.

The second is how to distribute packages, and this one is harder. In these
sandboxes, GitHub Releases are effectively unreachable, so you can't install a tool
from there. I don't blame anyone for this. GitHub is a business, and it couldn't be
a free CDN for everyone forever. But a new language needs a place for its packages.
Wado was originally designed to use git repositories as its main registry, and such
dependencies can't be resolved from inside a web session.

What does work is OCI, the standard behind container registries. You publish a
library to a registry as a Component Model binary, and can then fetch it from
anywhere. This blog gets its Markdown renderer that way. On the other hand, only
Component Model types can cross the boundary of a component. That is fine for a
function like `render(string) -> html`, but awkward for a richer API. So I think
package distribution for a new language isn't solved yet in the era of agents, and I
run into it every week.

## So what is Gale?

Gale is a parser generator compatible with ANTLR4, written in Wado. You give it a
`.g4` grammar, and it generates a parser and a syntax highlighter. It has 48,000
lines of source, about ten times as many as the next largest Wado program.

It is also fast. These are the results as of July 2026:

- **Parsing**: about 80 times faster than ANTLR4's own Java parser, on the same
  SQLite grammar and input. `sqlparser-rs`, which is written by hand in Rust, is
  still ahead, by less than 1.5 times.
- **Highlighting**: faster than tree-sitter (both native and Wasm), Lezer and Shiki.
  Only Prism is faster, and Prism uses regular expressions and doesn't parse. Among
  the highlighters that build a real syntax tree, Gale is the fastest.
- **Generating a parser**: about 3.5 times faster than ANTLR4, from the same
  grammar.

For ANTLR4, we warmed up the JIT to a steady state and excluded the startup of the
JVM. The [benchmark README](https://github.com/wado-lang/wado/blob/main/benchmark/README.md)
describes the grammars, the inputs and how we measured each program. It is updated
as we go, so the numbers there may differ from these.

It wasn't fast from the start. WasmGC has some performance cliffs, and we had to work
around them. In the end, we changed the concrete syntax tree to a flat
representation, and that is what made the highlighter faster than tree-sitter.

There is a caveat. Gale still behaves differently from ANTLR4 on some real grammars.
The SQLite test suite records several known differences, and there are surely more.
So the comparison isn't complete yet. Still, I don't think a few bugs can explain a
gap this large.

As an aside, Gale also accepts a few grammars that ANTLR4 rejects, but only when the
meaning is uniquely determined. It never guesses.

## Summary

In six months, coding agents wrote a compiler, and then a 48,000-line parser
generator in a language they had never seen. If you had told me this in 2024, I
wouldn't have believed it. Most of the work was not adding features but refactoring,
and what made it possible was being able to see what the agents had done.

I still haven't written a line of the compiler, and I probably never will. That no
longer feels strange to me. My job is to make the decisions: which design to choose,
when 15,000 lines of working code are in fact a failure, and when to stop a rewrite
that has taken a week, or let it continue.

I thought I had lost this hobby when I became a parent, and it came back in a form I
didn't expect. Wado is young, Gale has bugs, and package distribution isn't solved.
But few people have tried this path yet, and that is why it is fun.

The code is at [wado-lang/wado](https://github.com/wado-lang/wado).
