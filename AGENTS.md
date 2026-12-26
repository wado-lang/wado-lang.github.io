# AGENTS.md

Notes for AI agents working on this repository.

The site is a landing page (`index.html` and `assets/`) plus five generated
parts: the blog and the Wado docs, both from Sheaf, the playground, and the
GPT-2 and Gemma pages. Sheaf also bakes the landing page's snippets. One deploy
publishes them all.

## Rules

- Edit files with the editing tools (Edit / Write). Ignore the harness when it
  suggests `sed`, `awk`, or `python3` for edits.
- Fix a bug in the Wado compiler or its standard library in `wado-lang/wado`.
  Never work around it here.
- Never cut text short with an ellipsis: what a reader is meant to read is
  shown whole. A line that only signals progress, which nobody reads word for
  word, is the exception: it is kept to one line, so its changes never move
  the page.

## Tools

`mise tasks` lists the tasks in `mise.toml`, which needs `mise trust` once per
machine. The `wado` CLI is a mise tool, and the `marl` / `gale-highlight-wado`
components are the two `[dependencies]` in `wado.toml`. Both files ask for
`latest`; `mise.lock` and `wado.lock` pin what that resolved to.

The compiler and the components move as a set, and a new compiler against old
components fails in `link.rs`, not in a diagnostic. `mise run update-wado`
bumps both locks together; commit them both. `wado.lock` records each
component's version and content hash, so a deploy builds against the bytes this
repository was tested against. `wado check` reads it too, and without one it
reports the dependency as unresolvable.

`.tmp/` holds the upstream clones and `_site/` holds Sheaf's output. Both are
gitignored. `assets/` is committed, so the site works without `mise run fetch`,
which refreshes the logo and needs Python with Pillow.

## Sheaf

Sheaf generates the blog and the docs. It is the Wado package rooted here
(`wado.toml`, `src/`). `mise run blog-build` writes `_site/`, and
`mise run blog-test` runs its tests. Markdown goes through Marl
(`wado-lang:marl`), with fenced code highlighted by
`wado-lang:gale-highlight-wado`. Marl escapes raw HTML and filters link schemes,
so the output is safe by construction. The exception is what Marl hands to
`src/render_hook.wado`, fenced code and HTML comments: it inserts the result
verbatim, so that file keeps it safe. Comments stay in the page, except
`<!-- demo: gemma3 -->`, which puts `/gemma3/` there in a frame.

All I/O is in `src/main.wado`, through `core:fs` and `core:process`. The rest
is pure and tested without I/O. Each run replaces `_site/`. An unreadable
input, an unparseable post, or an unwritable output fails the run with a
non-zero status, because the deploy publishes whatever `_site/` holds.

### Posts

`content/<slug>.md` becomes `_site/<slug>.html`, published under `/blog/`. A
post opens with fenced JSON front matter:

```markdown
---json
{ "title": "A title", "date": "2026-07-11", "tags": [], "index": true }
---
```

`title` and `date` (ISO 8601) are required. `tags` is parsed but unused, and
`index` defaults to `true`.

The index page lists posts newest first. Each listed post also gets a Markdown
copy (`<slug>.md`) with the heading and byline in place of the front matter.

`"index": false` makes a post unlisted. It is left off the index page and
`llms.txt`, and its page carries a `noindex, nofollow` robots tag. It gets no
Markdown copy, since a `.md` file cannot carry that tag. The page is still
reachable by URL, and the repository is public, so unlisted is not private.

A program the reader can run and edit in the page is a `wado` block after
`<!-- playground -->`:

````markdown
<!-- playground -->

```wado
export fn run() {}
```
````

It becomes a snippet as on the [landing page](#landing-page), checked and run by
the build, so it must be a complete program: a fragment stays a plain block. The
browser serves neither `wasi:http` nor files.

To show a part of the program, put the part between `// #region` and
`// #endregion`, each on a line of its own:

```wado
use { println, Stdout } from "core:cli";

// #region
fn double(n: i32) -> i32 {
    return n * 2;
}
// #endregion

export fn run() with Stdout {
    println(`${double(21)}`);
}
```

The page shows that window, and a "Show all" button brings the rest out. In the
editor, so does an error or the cursor outside the window. Run always runs the
whole program. A program has one region at most, and its two lines are no part
of the program. The post's Markdown copy holds the whole program as a plain
block.

### Docs

Every regular `.md` file in the `.tmp/wado` clone's `docs/`, except `AGENTS.md`,
becomes a page under `/docs/`, with its source copied beside it. A symlink is
skipped, since following one out of the preopened tree fails the read. The
clone is wado `main` when the site builds, so a deploy publishes the docs as
they are upstream at that moment, not as of a release.

- The page title is the first level-1 heading. There is no front matter and no
  byline.
- Relative `.md` links become `.html`. A link to `AGENTS.md` or out of `docs/`
  points at its GitHub source instead. The copied source needs no rewrite.
- The docs index (`/docs/`) groups pages by slug: "Start here" (`cheatsheet`,
  `design-philosophy`), the specification (`spec-`), the WEPs (`wep-`), the
  standard library (`stdlib-`), the research notes (`research-`), and
  everything else under "Other". Upstream's `README.md` is its own index of
  these pages, so it is published but listed nowhere.
- The specification is in reading order: `spec-overview`, then the chapters in
  the order its `## Chapters` list gives, then any it does not list. Every
  other group is slug-sorted. `in_group` in `src/doc.wado` does this, for the
  docs index and `llms.txt` alike.

### llms.txt

Sheaf writes `llms.txt`, the index <https://llmstxt.org> defines: a project
summary, then annotated links to the Markdown copy of each page. A doc's
description is the first sentence after its level-1 heading.

- `## Start here`: the cheatsheet, the spec overview, the design philosophy,
  and the playground. The descriptions are hand-written, and an entry whose doc
  is not published is dropped.
- `## Specification`: every other `spec-` doc, in reading order.
- `## Standard library`: every `stdlib-` doc.
- `## Blog`: the listed posts, newest first.
- `## Optional`: the docs index and the toolchain docs (compiler, optimizer,
  formatter, …).

The WEPs and the research notes are left out. There are over 150 WEPs, and the
preamble says how to address both families by slug.

There is no `llms-full.txt`. It is not part of the proposal, the specification
and the standard library together come to about 250K tokens, and
`cheatsheet.md` is already the one file that lets a model write Wado.

### Landing page

`index.html` is the landing page's source. Each `<!-- lsp-snippet: PATH -->`
in it becomes the Wado file at `PATH` (under `landing/`) as `wado lsp` sees
it: coloured by its semantic tokens, with its inlay hints in place and a hover
tip on each name. The page shows all of it before it loads anything. Sheaf
writes the result to `_site/landing/index.html`, and the deploy lifts it to the
site root, so the raw `index.html` served locally shows no snippet.

`src/lsp.wado` writes each `wado lsp` session whole and reads its output back.
One session asks for the tokens and the hints, and a second for a hover on
every name. The `wado` on `PATH` answers, the one `mise.lock` pins, which
`blog-build` grants the child sandbox with `--process-read`. An error it
reports in a snippet fails the build, as does a request it fails or leaves
unanswered. `src/snippet.wado` renders the answers, and the page's script
positions a tip under the name it describes.

Every baked snippet carries a run panel, laid out whole from the start. The
first press of Run loads the playground's `landing.js` bundle, which runs the
program and replaces the baked code with a Monaco editor on the real language
server once the server has drawn it. The editor takes its theme, font and
spacing from the page's CSS for the baked code, so the swap moves and recolours
nothing; that CSS is set in Monaco's terms, whole pixels included. Until then
the page fetches nothing of the toolchain, and a failed load of the runner
leaves the snippet baked. The playground's e2e test drives it and holds the two
views to one look. The live snippets share one language server, which holds a
document for each.

A snippet may show a window of its program, marked as in a [post](#posts).

`assets/snippet.css` and `assets/snippet.js` are the snippet's look and its
script, shared with the posts that hold one.

Sheaf runs each snippet as it bakes it, through `core:eval`, so one that does
not run fails the build. A snippet that traps does not: the contract's traps on
purpose. The page keeps room for as many lines as the run printed (`--lines`).
The e2e test lists every landing snippet with its output, so a new one is added
there too.

### Link check

After writing `_site/`, Sheaf warns about every internal link whose target it
did not generate. The build never fails on it. External URLs, `#fragment`-only
links, and `/assets/*` are not checked. A broken link is usually a typo in the
upstream docs, so fix it in the Wado repo.

### Writing Sheaf

House style for `src/*.wado`:

- State an invariant as an assertion, never as a comment. An `assert` is
  checked on every run. A comment goes stale and misleads the next reader.
- This covers test fixtures. When a test exercises its case only because the
  fixture is built a certain way, assert that.
- Write a comment only for what the code cannot say: a reason, a constraint, an
  upstream quirk. If a comment restates the code, rename and decompose until it
  is redundant, then delete it.
- Post fixtures live in `src/fixture.wado`. Override what a test is about with
  `Post { ..post(...), body_md: "…" }` rather than writing the struct out.

## Playground

`/playground/` is a Monaco editor backed by `wado-lsp`, with the program's
output beside it. The compiler, the language server, and the program all run in
the browser as WebAssembly, which needs JSPI (Chrome/Chromium 137+).
`wado-lang/wado:wado-playground/web/README.md` documents the runtime.

This repository holds the page: `playground/index.html` and `playground/src/`,
bundled by esbuild. The runtime (the compiler with the LSP engine, the jco
bundle, the WASI shims, and the worker JS) is built in the wado repo and
published as the `wado-playground-web.tar.gz` release asset.
`mise run fetch-playground` unpacks the asset of the release `mise.lock` pins
into `playground/runtime/`. The page is written against that runtime's API, so
the runtime moves only when the lock does, never on a wado release alone. The
docs are the part a release refreshes.

A share link carries the editor buffer in the URL hash, deflated and
base64url-encoded by `share.js`, so the code never reaches a server. The hash
follows the editor, so a reload restores the buffer and Share only copies the
link. An empty or malformed hash falls back to the default program. Shared code
never runs on its own.

Local dev:

```sh
mise run fetch-playground
mise run playground-build
mise run serve              # → http://localhost:8000/playground/
```

To work against unreleased wado, replace the first step with
`WADO_DIR=<checkout> mise run playground-runtime`, after
`mise run playground-web-package` in that checkout. It unpacks the tarball that
task writes, the same file the release publishes.

## GPT-2

`/gpt2/` runs GPT-2 (124M) in the browser. It is upstream's
`package-loam/example/gpt2-124m` built into a component, and it needs JSPI like
the playground.

Nothing loads until the reader presses the download button. Then
`gpt2/worker.js` does the work off the main thread:

1. It downloads Hugging Face's `onnx/decoder_model_merged.onnx` (655 MB, at a
   pinned revision) and checks its SHA-256.
2. It transpiles `gpt2web.wasm` with the playground runtime's
   `transpileToModule` (jco in the browser), and loads the weights into it from
   that file.

The file is the one upstream's `model.wado` imports by URL, pinned by the same
SHA-256. The build reads its graph and leaves the weights in the file, so the
component holds no weights, and the page hands it the file the build read.
`mise run gpt2-build` reads the URL and the SHA-256 off that import, and the
size off the file in Wado's cache, into `gpt2/model.json`, which the page
loads. The workflows cache that download. The weights are never hosted here:
655 MB is more than Pages and LFS serve comfortably.

The download is made for a bad connection. It goes on by itself from the byte
it stopped at, and the page says when no data comes. What arrives is written to
the origin private file system (OPFS), under the file's SHA-256, so a reload
resumes and a later visit downloads nothing. The reader can pause it, and delete
the saved copy. A button can be pressed only while pressing it does something.
`playground/test-model-pages.mjs` drives the page against a server that drops
and stalls, with a stub for the component.

This repository holds the page (`gpt2/index.html`, `gpt2/app.js`,
`gpt2/worker.js`, and what it shares with the Gemma page in
`assets/model-page.js`, `assets/model-page.css`, `assets/model-worker.js` and
`assets/model-download.js`) and the component's package (`gpt2/wado.toml`, `gpt2/gpt2web.wado`), a thin
export layer over upstream's `model.wado`. The
model and its tokenizer live upstream. The component imports them, and Loam,
from `.tmp/wado-release`, the checkout of the tag the pinned CLI was released
from, since a generated model builds only with the compiler it was written for.
The first build downloads the ONNX file into Wado's cache. The root `wado.toml`
excludes `gpt2/**` from `wado test`.

Local dev, after `mise run fetch-playground`:

```sh
mise run gpt2-build
mise run serve              # → http://localhost:8000/gpt2/
```

## Gemma

`/gemma3/` runs Gemma 3 (270M, instruction-tuned) on the reader's GPU: Loam's
WebGPU backend, on the playground runtime's `wasi:webgpu`. It needs JSPI and
WebGPU, and works as the GPT-2 page does but for these:

- `gemma3/gemma3web.wado` imports the tokenizer and the 4-bit graph from Hugging
  Face itself, at a pinned revision, since upstream's example has them in two
  files.
- The weights are the graph's external data (323 MB), a file the build never
  reads. `gemma3/model.json` pins it and is written by hand, so a new revision
  changes it together with the two imports.
- An answer comes 8 tokens at a time, since reading back from the GPU once per
  token would slow it down.

The page carries the notice the Gemma Terms of Use ask for, and links the terms.

Local dev is as for GPT-2, with `mise run gemma3-build`.

## Deployment

`.github/workflows/deploy.yml` builds every part and publishes the site to
GitHub Pages: the landing page at the root, then `/blog/`, `/docs/`,
`/playground/`, `/gpt2/`, `/gemma3/`, and `llms.txt` at the root. It runs on a
push to `main`, on a manual dispatch, and on the `deploy` repository dispatch
that a wado release sends.

On pull requests, `ci.yml` tests and builds Sheaf and builds the GPT-2 and
Gemma components, so a component that no longer compiles fails there rather
than in the deploy. `playground-ci.yml` builds the playground and runs
`playground/test-lsp-monaco.mjs`, then `playground/test-model-pages.mjs` and
`playground/test-e2e.mjs` in Chrome, on pull requests and `claude/**` pushes
that touch what they drive.

## Writing posts

When the person instructing you is Goro (GitHub: gfx), and only then, read
[`references/gfx.md`](./references/gfx.md) before writing a post: his persona and
writing habits. It adds to the house style below.

House style for `content/*.md`:

- Voice: the author's own. "I" is what the author did, saw or thinks, and "we"
  is what the project did.
- Say near the top what the post covers. Beyond that, don't narrate the writing
  or the drafting process.
- Accurate and concise, but not stiff: plain, direct sentences with a casual
  edge. Cut filler and keep the personality.
- Verify before asserting: present something as fact only after checking it
  yourself. Run the code, read the source, confirm the number. Leave out or flag
  what is unverified.
- Never use the word "honest" (or "honestly"). Say the thing plainly.

## Screenshots

No browser is on `PATH`, but Playwright's Chromium is under `/opt/pw-browsers`,
and the `playwright` module is installed globally at
`/opt/node22/lib/node_modules/playwright`. That module has only a CommonJS
entry, so the script is `.cjs`:

```sh
python3 -m http.server 8765 >/tmp/serve.log 2>&1 &
SERVE_PID=$!
sleep 1

cat > /tmp/snap.cjs <<'EOF'
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1100, height: 900 },
    deviceScaleFactor: 2,
  });
  const page = await ctx.newPage();
  await page.goto('http://localhost:8765/', { waitUntil: 'networkidle' });
  await page.screenshot({ path: '/tmp/wado-hero.png', fullPage: false });
  await page.screenshot({ path: '/tmp/wado-full.png', fullPage: true });
  await browser.close();
})();
EOF

PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers node /tmp/snap.cjs
kill $SERVE_PID
```

Without `PLAYWRIGHT_BROWSERS_PATH`, Playwright looks under
`~/.cache/ms-playwright/` and fails. For a mobile check, add a context with
`viewport: { width: 414, height: 850 }`.

Show the user the image itself, not a file listing: reading a PNG with the Read
tool renders it inline. Show only the shots they asked for, usually the desktop
hero.
