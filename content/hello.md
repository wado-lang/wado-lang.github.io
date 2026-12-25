---json
{
    "title": "Hello, Wado!",
    "date": "2026-07-11",
    "author": "FUJI Goro",
    "description": "Wado is a statically typed, garbage-collected language for one platform: WebAssembly's Component Model and WASI 0.3. This post covers what that platform is, what it still lacks, and how it shaped the language.",
    "tags": [],
    "index": true
}
---

Wado is a statically typed, garbage-collected programming language. It has what
you would expect of a modern language: generics, traits, and exhaustive pattern
matching. What is unusual is that it targets only one platform, WebAssembly's
Component Model and WASI 0.3.

In the first half of this post, I explain what that platform is, including its
weaknesses. In the second half, I look at how it shaped the language.

Here is "Hello, world!" in Wado:

<!-- playground -->

```wado
#!/usr/bin/env -S wado run
use { println, Stdout } from "core:cli";

export fn run() with Stdout {
    println("Hello, world!");
}
```

Most of this should look familiar, except for `with Stdout`. In Wado, a function
that prints a line has to say so in its type. Why is that? The answer comes from
the platform, so let me start there.

## What are the Component Model and WASI 0.3?

WebAssembly (Wasm) is well known as a fast, sandboxed compilation target. But
core Wasm is quite minimal. It has numbers, linear memory and functions, and
that is about all: no strings, no records, no lists. So two modules written in
different languages have no standard way to pass a string, let alone a list of
structs. For years, we got by with ad-hoc conventions on raw memory.

The Component Model (CM) solves this. It is a language-neutral type system on top
of Wasm, with types such as `string`, `list`, `record`, `variant`, `enum`,
`flags` and `resource`. A _component_ is a unit of Wasm behind an interface
written in those types, and components can be combined whatever language each was
written in.

You can think of components as _nanoservices_. Microservices are
language-independent units that talk over a standard protocol. The Component Model
is the same idea at a much finer grain, where the boundary is a Wasm call instead
of a network hop. And the way you connect components doesn't depend on whether
they run in a browser or on a server.

WASI 0.3 is, in other words, the standard library written in those types:
filesystems, sockets, HTTP, clocks and so on, each as a Component Model
interface. Its main feature is first-class async, built on futures and streams.

## The platform has weaknesses, too

I think this is a really exciting stack. That said, it has some weaknesses today.

- **Crossing a component boundary has a cost.** It is far cheaper than JSON, but
  values still have to be converted on the way in and out. If you make a component
  out of a very small piece of logic, the boundary can cost more than the logic.
  Core Wasm had the same problem, one level down.
- **Browsers don't support it yet.** The Component Model is still a draft, so this
  is understandable. Still, we can't simply say that it "runs everywhere" today.
- **The async ABI of WASI 0.3 is complicated.** It is powerful, but heavy, and the
  overhead grows with the complexity. It reminds me a little of the second-system
  syndrome.

I knew all this, and still chose the platform for Wado. The usual way to support
Wasm is to add it as one backend among many, and then generate glue code to reach
the Component Model. I think a language designed for the Component Model from the
start can get there far more directly.

Wado's type system shows what this means. It has three separate kinds of type
where Rust has only `enum`: `variant` for a sum type with payloads, `enum` for
cases without payloads, and `flags` for a set of bits. That is because the
Component Model has those three.

## So what is `with Stdout`?

`Stdout` is not something Wado invented. It is the standard output interface of
`wasi:cli`, a part of WASI.

In Wado, **every WASI interface and resource is an effect**, and a function's
effects are part of its type. Printing a line touches the outside world, so a
function that prints has `with Stdout`.

Effects are known as a feature of functional programming, but that is not why Wado
has them. They are how WASI appears in Wado's type system. In other words, the
boundary of the platform and the effects of the language are the same thing.

## No borrow checker, just GC

Wado's syntax looks a lot like Rust's, but Wado is not Rust. It has no lifetimes,
no borrow checker, no ownership, no `unsafe` and no macros. Memory is managed by
Wasm's garbage collector.

Instead, Wado has value semantics. Assigning a value or passing it to a function
makes a deep copy, and only references (`&T` and `&mut T`) share. So you can think
about what your code means, without thinking about who owns what.

Isn't that slow, with a GC and a copy on every assignment? It does sound slow, but
the optimizer removes most of the cost. Some Wado programs run about as fast as
Rust, and some are clearly slower, but it is rarely as bad as it sounds.

On the other hand, the Wasm that Wado generates is small, often far smaller than
what Rust generates for the same program. This matters when you ship many small
components and combine them. The benchmarks deserve a post of their own, so I
leave the details for another day.

## Other features

This post is not a manual, so I only list a few more features here:

- effect _handlers_, which let you handle an effect as well as declare it
- assertions in the style of power-assert, which can't be disabled
- exhaustive pattern matching with `match`, plus `if let` and a `matches` operator
- template strings with typed formatting

The [language specification](/docs/spec-overview.html) covers all of them.

## Summary

Wado is a language designed for the Component Model and WASI 0.3 from the start.
The platform still has weaknesses, but it is also where a good part of the
language comes from, such as the three kinds of type and the effects.

By the way, this blog is made with Wado as well. _Sheaf_, the static site
generator, is a Wado program, and _Marl_, the Markdown processor it uses, is
written in Wado too. There is no server and no database: it reads Markdown and
writes HTML. It is a small thing, but it only works if the language does.

There is more to write about, so I'll be back soon.
