---json
{
    "title": "Checking Wado's Trait Resolution Against a Souther Model",
    "date": "2026-11-16",
    "author": "FUJI Goro",
    "description": "I wrote the rules of Wado's trait resolution as an executable model, and compared it with the compiler on 888 generated programs. It found two compiler bugs. This post explains how it works.",
    "tags": [],
    "index": true
}
---

_Update, December 2026: the three problems found here are settled now. Both bugs are
fixed, `N::m(&x)` selects the same method as `x.m()`, and the specification says which
reading of the unclear rule is right: two traits at one level are an error. Also, the
marker `unchecked` is now `vouched`._

When you call `x.m()`, which impl runs? Wado's specification answers this in four short
rules. They are short enough to write as a small program, and then that program can check
the compiler. We ran it against 888 generated programs, and it found two compiler bugs on
the first try.

In the first half of this post, I explain the rules and how we turned them into a program.
In the second half, I show how we compared it with the compiler, and what we found.

## Which impl runs?

In Wado, as in Rust, a type gets methods from _impls_. There can be several impls to choose
from for one method call:

```wado
trait Alpha with () {
    fn m(&self) -> String;
}

struct Pair<A, B> { a: A, b: B }
type N = Pair<i32, i32>;             // a newtype: a distinct type over Pair<i32, i32>

impl<X> Alpha for Pair<X, i32> { … }  // a "head" impl: any Pair whose second argument is i32
impl Alpha for N { … }                 // an "exact" impl: written for N itself

let x: N = { a: 1, b: 2 };
x.m();                                 // which one runs?
```

Choosing one is called _trait resolution_.
[The specification](/docs/spec-traits.html) gives the rules in this order:

1. An inherent method (`impl N { fn m … }`) comes before every trait method.
2. The newtype comes before its base. An impl for `N` comes before one for
   `Pair<i32, i32>`.
3. The more specific impl comes first: one for the exact type, then one for its head, and
   then a _blanket_ impl (`impl<T: Bound> Alpha for T`), which applies to any type that
   meets a bound.
4. If there is still a tie, it is an error, and the error says how to fix it.

In the example above, the impl for `N` runs, because of rule 2.

Each rule is simple. The difficulty is in the number of combinations: which impls exist, at
which level they are, whether the bound of a blanket holds, and which traits are imported.
Every combination has one right answer.

There are also several ways to write a call: `x.m()`, `N::m(&x)`, `Alpha::m(&x)`, or a call
inside a generic function. The last two name the trait, so they never select an inherent
method or an impl of another trait. Apart from that, all of them should give the same
answer.

Trait resolution has had many bugs in Wado. The tests in the repository are programs that
someone wrote by hand, so they check only the combinations that someone thought of.

## Rules as a program

So we took another approach, in three steps:

1. Write the rules as a small program, separate from the compiler. This is the _model_. It
   takes a description of a situation, that is, which impls exist and how the call is
   written, and answers which impl should run.
2. Generate every situation within some bounds.
3. For each situation, write a real Wado program, compile and run it, and compare the result
   with the model's answer.

If the two disagree, something is wrong: the compiler, the rules, or the comparison itself.
You have to read the case to know which, but all three are worth knowing.

The model has to be easy to read, because we compare it with the specification by eye. We
wrote it in [Souther](https://github.com/souther-lang/souther), a language for writing down
rules. Two of its features matter here. It checks the examples in a model when it compiles
the model, and it can compile a model to a WebAssembly component, which Wado can call.

## What does the model look like?

The model has one receiver, the `N` above, and two traits, `Alpha` and `Beta`, which both
declare `m(&self)`. Four facts describe each candidate impl: its trait, its target, its level,
and whether its bound holds.

```text
data TraitName = Alpha | Beta
data Target = Exact | Head | Blanket
data Level = AtNewtype | AtBase

data Candidate = { name: String, trait: TraitName, target: Target, level: Level, boundHolds: Bool }
```

Each rule of the specification is a function. For example, this is rule 2, the newtype before
its base. If there are candidates at the newtype's level, it keeps only those:

```text
let firstLevel (cs: List<Candidate>): List<Candidate> =
    if List.any(c -> c.level == AtNewtype, cs) then List.filter(c -> c.level == AtNewtype, cs) else cs
```

Rule 3 then keeps the most specific candidates. After that, there is one candidate, none, or a
tie. A tie is one of the errors in the specification:

```text
let answer (top: List<Candidate>, applying: List<Candidate>): Selected | AmbiguousTraits | AmbiguousBlankets | AmbiguousHeads | DuplicateImpl | NotImported | NoMethod =
    match List.get(0, top) with
        | None -> if List.isEmpty(applying) then NoMethod else NotImported
        | Some first ->
            if List.length(top) == 1 then Selected { name = first.name }
            else if List.any(c -> c.trait /= first.trait, top) then AmbiguousTraits
            else {
                match first.target with
                    | Blanket -> AmbiguousBlankets
                    | Head -> AmbiguousHeads
                    | Exact -> DuplicateImpl
            }
```

Of course, the model is useful only if it agrees with the specification. So we wrote the
examples in the specification as rows of the model. If a row doesn't hold, the Souther compiler
refuses to build the model:

```text
example resolve
    | "the newtype before its base"
        : (Call { candidates = [ Candidate { name = "a", trait = Alpha, target = Blanket, level = AtNewtype, boundHolds = true }
                               , Candidate { name = "b", trait = Alpha, target = Exact, level = AtBase, boundHolds = true } ]
                , inherent = NoInherent, scope = BothImported, form = MethodCall })
        -> Selected { name = "a" }
```

In other words, a blanket impl at the newtype's level comes before an exact impl at the base's
level, because rule 2 comes before rule 3.

## Calling the model from Wado

The program that does the comparison, the _driver_, is written in Wado. For every situation it
generates, it has to ask the model for the right answer. This is why it matters that Souther
compiles to a component.

A component describes its interface in WIT, the interface definition language of the Component
Model. The data types of the model become WIT types:

```wit
enum target { exact, head, blanket }
enum level { at-newtype, at-base }
record candidate { name: string, trait: trait-name, target: target, level: level, bound-holds: bool }
variant resolve-result { ambiguous-blankets, ambiguous-heads, ambiguous-traits, duplicate-impl, no-method, not-imported, selected(selected) }

resolve: func(call: call) -> result<resolve-result, refusal>;
```

Wado can import a component directly, and the WIT types become Wado types. You don't need a
binding generator or glue code:

```wado
use { "souther:typed-program/resolution" as Model, "souther:typed-types/resolution" as T }
    from "./resolution.wasm" with { type: "wasm" };
```

So the driver writes a situation as an ordinary Wado value, and reads the answer with an ordinary
`match`:

```wado
let candidate: T::Candidate = { name: "c1", trait: Alpha, target: Exact, level: AtBase, bound_holds: true };

fn expected(call: T::Call) -> String {
    return match Model::resolve(call) {
        Ok(Selected(s)) => s.name,
        Ok(AmbiguousTraits) => "error: ambiguous traits",
        Ok(AmbiguousBlankets) => "error: ambiguous blankets",
        Ok(AmbiguousHeads) => "error: ambiguous heads",
        Ok(DuplicateImpl) => "error: duplicate impl",
        Ok(NotImported) => "error: not imported",
        Ok(NoMethod) => "error: no method",
        Err(_) => panic("the model refused a call"),
    };
}
```

This has three advantages:

- **Asking is cheap.** The model runs in the same process as the driver, so a question is just a
  function call. We don't have to start another program for each question.
- **There is nothing to convert by hand.** The driver doesn't write JSON for the model or parse its
  answer, and the types are checked on both sides. If the model gets a new kind of answer, the
  `match` above doesn't compile until the driver handles it.
- **Both sides come from one value.** The driver generates the Wado source of the impls from the
  same list of `T::Candidate` that it sends to the model. So the program we run is always the
  situation that the model answered for.

## What did we generate?

The driver tries every combination within these bounds:

- **Candidate impls**: zero, one or two. There are twelve kinds, six for each trait: an exact impl
  for `N` or for `Pair<i32, i32>`, a head impl for `Pair`, a blanket whose bound holds at `N` or at
  `Pair<i32, i32>`, and a blanket whose bound doesn't hold. We never pair two exact impls of one
  trait at one level, because the compiler rejects them where they are written.
- **An inherent method**: on the newtype, on the base, or none. We tried this only with one
  candidate.
- **Imports**: both traits, or only `Alpha`.
- **The call**: `x.m()`, `N::m(&x)`, `Alpha::m(&x)`, and `go(&x)`, where `fn go<T: Alpha>(t: &T)`
  calls `t.m()`.

For each combination, the driver writes a small program in two files. One is a library with the
traits and the impls, and the other is a main module that imports some of them and makes the call.
Then the driver runs `wado run` on it through `core:process`, and reads what the program printed, or
the error that the compiler reported.

## What did we find?

| Programs | Agreed with the model | Disagreed |
| -------- | --------------------- | --------- |
| 888      | 775                   | 113       |

There are three causes behind the 113 disagreements.

### Two compiler bugs

The first bug is that a method call on a newtype doesn't find an impl written for one instantiation
of its base. The error message even contradicts the code:

```wado
struct Pair<A, B> { a: A, b: B }
type N = Pair<i32, i32>;
impl Alpha for Pair<i32, i32> { fn m(&self) -> i32 { return 1; } }

test {
    let x: N = { a: 1, b: 2 };
    assert x.m() == 1;   // error: type `Pair<i32, i32>` does not implement trait `Alpha`
}
```

A head impl (`impl<X> Alpha for Pair<X, i32>`) works, and so does a base that isn't generic.

The second bug is close to the first. If a program calls the same impl both on a `Pair<i32, i32>`
and on an `N`, the compiler generates the impl twice under two names, and crashes.

These are [#2643](https://github.com/wado-lang/wado/issues/2643) and
[#2644](https://github.com/wado-lang/wado/issues/2644). They explain all the disagreements in `x.m()`
and `Alpha::m(&x)`.

### `N::m(&x)` follows different rules

We already knew about this one. The design document says that the different ways to write a call don't
share one implementation yet. What is new is that we have concrete cases now. `N::m(&x)` doesn't see
blanket impls, and it ignores rule 2. It complains about a trait that isn't imported, even when an
imported one has the method. It also treats an inherent method on the base differently from `x.m()`.

### One unclear rule in the specification

The third cause is in the specification itself. It lists "two traits declaring the method name" as a
kind of tie under rule 4. The reason it gives is that two traits share no contract, so the call has to
name one of them. You can read this in two ways:

- By the reason, every such call is an error.
- By its place under rule 4, the other rules come first. So an exact impl of `Alpha` comes before a
  head impl of `Beta`.

The compiler does the second. The model had to choose one as well, so it follows the compiler for now.
What the specification should say is still an open question.

## Does it work for any rule?

By the way, before trait resolution we tried the same method on a smaller rule: when does a call marked
`unchecked` still have its contract checked? It depends on the command (`wado run`, `wado test` and so
on), the optimization level and the `-f` flags. If the specification has no answer, this model answers
`SpecSilent` instead of guessing.

| Runs | Agreed with the model | Disagreed | The specification has no answer |
| ---- | --------------------- | --------- | ------------------------------- |
| 120  | 96                    | 0         | 24                              |

All 24 come from one question: what happens if you give both `-f contract-checks` and
`-f no-contract-checks`? In the compiler, the later flag always wins, but the specification doesn't
say so.

That rule was already written precisely, so there was little to find. I think this method is worth the
effort for rules with many conditions, such as trait resolution.

## Summary

We wrote the rules of trait resolution as a Souther model, called it from Wado as a component, and
compared it with the compiler on 888 programs. It found two compiler bugs, gave us concrete cases of a
gap we knew about, and showed that one rule in the specification is unclear.

Next, we will fix the two bugs. Then we will add references, variadic impls and imports across modules to
the model, and run it again.
