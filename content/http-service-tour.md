---json
{
    "title": "A Tour of Wado Through an HTTP Service",
    "date": "2026-07-13",
    "author": "FUJI Goro",
    "description": "A walk through example/http_bin.wado, a small clone of httpbin on the Component Model's wasi:http/service world, to see what a real program in Wado looks like.",
    "tags": [],
    "index": true
}
---

A list of features tells you what a language has, but not what it is like to write
a program in it. So in this post, I read one real program from top to bottom.

The program is
[`example/http_bin.wado`](https://github.com/wado-lang/wado/blob/main/example/http_bin.wado),
a small clone of httpbin. httpbin is a service that sends back what you sent to it,
which is handy when you write an HTTP client. The clone has endpoints such as
`/get`, `/headers` and `/status/:code`, and uses the standard library a lot.

In the first half, I look at the shape of the service. In the second half, I look at
how it handles a request, and at some details of the language.

First, let's run it:

```
$ wado serve example/http_bin.wado
HTTP server listening on http://0.0.0.0:8080/

$ curl -i --http2-prior-knowledge http://localhost:8080/get
HTTP/2 200
server: ./http_bin.wado
content-type: application/json
trailer: server-timing

{
  "method": "GET",
  "path": "/get",
  "args": {},
  "headers": {
    "user-agent": "curl/8.5.0",
    "accept": "*/*"
  },
  "origin": "",
  "url": "http://localhost:8080/get",
  "body": null
}
server-timing: app;dur=0.261
```

Two things here are worth a note.

- The last line is a trailer, a header that comes after the body. The handler sends
  it when it knows how long the request took. Over HTTP/1.1, you get it if you ask
  for it with `curl -H 'TE: trailers'`.
- The program has no code for HTTP/2. `wado serve` speaks both HTTP/1.1 and HTTP/2,
  and `wasi:http` doesn't depend on the version of the protocol.

## The shape of a service

### A file can be a script

You can make a Wado file directly executable with a shebang. For a service, it looks
like this:

```wado
#!/usr/bin/env -S wado serve
```

### The standard library and WASI are modules

The program starts with its imports. These are some of them:

```wado
use { Request, Response, Method, Scheme, ErrorCode } from "wasi:http";
use { MonotonicClock } from "wasi:clocks";
use { HashMap } from "core:collections";
use { decode } from "core:base64";
use { Serialize } from "core:serde";
use { Url } from "core:url";
use { Router, PathParams } from "core:router";
use json from "core:json";
```

They work in the same way as ES modules. `core:*` is Wado's own library, and `wasi:*`
is WASI. In other words, you import a WASI interface just as you import a JSON
library.

### The type says what a function uses

This is the signature of the handler:

```wado
export async fn handle(request: Request) -> Result<Response, ErrorCode>
    with (MonotonicClock, Request, Response) {
```

The `with` clause lists the effects of the function, that is, the parts of WASI it
uses. `MonotonicClock`, for example, is there because the handler measures time. A
function without `with` uses none of them, so you can tell a pure function at a
glance. I wrote about why Wado has effects in [the first post](/blog/hello.html).

`async fn` makes it an async function of the Component Model. The host can suspend
it and resume it later.

### `task return` sends the response, and the handler goes on

```wado
task return Result::Ok(move response);

let body = if gzip { compress(&resp.body, Format::Gzip) } else { resp.body };
body_tx.write_raw_all(body.as_slice());
(move body_tx).drop();
```

`task return` gives the result to the caller without ending the function. So the
handler can write the body, then the trailer you saw above, and finally the access
log, all after it has returned the response.

`move` gives a value away. A response or a stream is a resource, which can't be
copied, so it is a compile error to use one after you moved it.

## Handling a request

### Routes are closures

`core:router` is the router of the standard library:

```wado
let mut r = Router::<Handler>::new();
r.get("/", |_req, _p| respond_home());
r.get("/get", |req, _p| echo(move req, false));
r.post("/post", |req, _p| echo(move req, true));
r.get("/status/:code", |_req, p| respond_status(p["code"]));
r.any("/anything/*rest", |req, _p| respond_anything(move req));
```

Each route has a closure with the same type, `Handler`, and `p` holds what matched
`:code` in the path. As the router knows every route, it can also tell which methods
a path allows. The handler uses this for `405 Method Not Allowed`.

### `match` is an expression, and works on strings

A client can compress the body of a request, and says how in the `Content-Encoding`
header. This part of the program undoes it:

```wado
decoded = match coding {
    "gzip" | "x-gzip" => decompress(&decoded, Format::Gzip, max_size)?,
    "deflate" => decompress(&decoded, Format::Zlib, max_size)?,
    _ => {
        return Result::Err(BodyError::UnsupportedCoding(coding));
    },
};
```

`match` returns a value, and you can use string literals as patterns. Errors are
values, too. `?` returns from the function if `decompress` fails, and converts the
error to a `BodyError` on the way.

### Tuples have one syntax

```wado
let [trailers_future, trailers_tx] = Future::<Result<Option<Trailers>, ErrorCode>>::new();
let [body_rx, body_tx] = Stream::<u8>::new();
```

`Stream::<u8>::new()` returns two values, the end to read from and the end to write
to. This is just a tuple. `[a, b]` is a tuple in a type, in an expression and in a
pattern, so there is no separate syntax for multiple return values.

### JSON needs no schema

```wado
struct RequestInfo {
    method: String,
    path: String,
    args: HashMap<String, String>,
    headers: HashMap<String, String>,
    origin: String,
    url: Url,
    body: Option<String>,
}

impl Serialize for RequestInfo;
```

This is the JSON you saw at the beginning. The compiler derives the serializer from
the types of the fields, so there is no macro and no schema file. The last line asks
it to do so, and it is a compile error if a field can't be serialized.

The names in JSON don't have to be the names in Wado:

```wado
#[wire(name_policy = "kebab-case")]
struct UserAgentResponse {
    user_agent: Option<String>,
}

impl Serialize for UserAgentResponse;
```

With this attribute, `user_agent` is `user-agent` in JSON. So you can follow the
naming convention on each side.

## Details of the language

### `match` has to cover every case

```wado
fn scheme_name(s: Option<Scheme>) -> String {
    return match s {
        Some(_::Http) => "http",
        Some(_::Https) => "https",
        Some(Other(name)) => name,
        null => "http",
    };
}
```

`Scheme` comes from `wasi:http`, and it is a variant, a sum type whose cases can have
payloads. `Other` has one, the name of the scheme. If you forget a case, the compiler
tells you which one. For example, without the second line it says
``missing case `Some(_::Https)` ``.

### Template strings can format numbers

```wado
trailers.append(
    "server-timing",
    `app;dur=${elapsed_ms:0.3f}`.bytes().collect() as FieldValue,
);
```

A template string is like TypeScript's, but you can write a format after `:`. Here,
`0.3f` means three decimal places, so the result is something like `app;dur=12.345`.

### `if let` can have a condition

```wado
if let Some([name, value]) = param.split_once("=") && name.trim_ascii().eq_ignore_ascii_case("q") {
    q = f64::from_str(value.trim_ascii()).unwrap_or(0.0);
}
```

This is from [`http_gzip.wado`](https://github.com/wado-lang/wado/blob/main/example/http_gzip.wado),
which the program imports. It reads the weight in a header such as
`Accept-Encoding: gzip;q=0.5`. It matches a pattern and checks a condition at the
same time, and you can use `name` and `value` in the body, too.

### A file can be included at compile time

```wado
global HOMEPAGE: ByteList = #include_bytes("./http-bin-index.html");
```

The HTML of the home page is in a file of its own, because that is easier to edit.
The compiler puts it into the `.wasm` file, so the program doesn't read a file when
it runs, and you don't have to ship the HTML separately.

## Summary

None of these features is big on its own. But I think they show what Wado is like
when you use them together: effects are in the type, errors are values, there is one
syntax for one idea, and you can see the Component Model instead of having it hidden
from you.

The example has more than I showed here, such as gzip for responses and a limit on
the size of a request body.
[The source](https://github.com/wado-lang/wado/blob/main/example/http_bin.wado) is
about 500 lines, including its tests.
