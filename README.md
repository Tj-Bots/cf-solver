# cf-solver

Self-hosted anti-bot solver. One HTTP endpoint, six modes, real Chromium behind it.

Built on Bun, rebrowser-puppeteer and Xvfb. A small pool of pre-warmed pages keeps the first request fast, and `iuam` results are cached in memory.

## Modes

Every mode is `POST /cloudflare` with `{"mode": "...", ...}`. `POST /v1` is a separate, FlareSolverr-compatible endpoint (see below) and isn't one of these modes.

| Mode | What it's for | Solves | Returns | Cached / fast again? |
| :--- | :--- | :--- | :--- | :--- |
| `turnstile` | Get a Turnstile token for a site key, to submit yourself | Cloudflare Turnstile widget | `token` | No — each token is single-use |
| `iuam` | Pass the "Just a moment..." interstitial on a URL | Cloudflare's JS/"I'm Under Attack Mode" challenge | `cf_clearance` cookie + matching `user_agent` | Yes — response cached 30 min (`ttl` to change) |
| `browse` | Open a real page, optionally run your own JS in it | Whatever challenge sits in front of the page (Cloudflare, generic JS gates) | `nav`, `result`, `final_url`, `title`, `cookies`, `html` | Indirectly — `cf_clearance` stays in the shared browser, so the same host is fast again |
| `recaptcha` | Get a reCAPTCHA v3 token for a site key | reCAPTCHA v3 (score-based) | `token` | No — tokens are single-use and expire in minutes |
| `awswaf` | Clear an AWS WAF JS challenge on a URL | AWS WAF Bot Control challenge | `aws-waf-token` cookie + `user_agent` | Indirectly — the cookie persists in the shared browser for that host |
| `submit` | Submit a real `<form>` already on a solved page | Nothing by itself — it's the delivery step after a challenge above has already been solved on that page | `status`, `json`/`text` of the response, `final_url` | Indirectly — same browser, same cookies |

A rough rule of thumb: `iuam`/`browse` get you *past the gate* and hand you a cookie or a page; `turnstile`/`recaptcha` get you a *token* that your own request has to carry; `awswaf` is both (a cookie you carry); `submit` is the last step when the "form" needs real browser fingerprint to be accepted, not another HTTP client.

## Run

Docker:

```bash
docker build -t cf-solver .
docker run -d --name cf-solver --restart unless-stopped -p 8742:8742 \
  --cpus 2 --memory 2g --shm-size 1g \
  --tmpfs /tmp:rw,exec,size=1g cf-solver
```

`--cpus` and `--memory` cap what the container can use, so a runaway browser can never starve the rest of the machine. `--shm-size 1g` stops Chromium from crashing on heavy pages. As a rule of thumb give about 300 MB of memory per concurrent page and set `BROWSER_LIMIT` to match.

Local (needs Bun and Chromium):

```bash
bun install
bun start
```

`GET /` returns the version and the available modes.

`GET /health` returns `200` when the browser is up and `503` when it is not. It also reports queue length, ready pages, served requests and memory use. Add `?deep=1` to actively probe the browser. The Docker image has a built-in `HEALTHCHECK` that uses it.

The server watches its own browser. If Chromium crashes it is relaunched on the next request, and if it hangs the watchdog restarts it. It is also recycled every `RECYCLE_AFTER` requests to keep memory flat.

### Environment variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `8742` | Server port |
| `AUTH_TOKEN` | none | If set, every request to `/cloudflare` and `/v1` must send it as `authToken` in the body, as `X-Auth-Token`, or as `Authorization: Bearer ...` |
| `BROWSER_LIMIT` | `8` | Max concurrent pages |
| `MAX_QUEUE` | `100` | Requests allowed to wait for a free slot |
| `QUEUE_TIMEOUT` | `30000` | Max wait in the queue in ms before `429` |
| `TIMEOUT` | `60000` | Default solve timeout in ms |
| `PAGE_POOL_SIZE` | `3` | Pages kept warm (`0` disables) |
| `HEALTH_INTERVAL` | `30000` | Watchdog probe interval in ms |
| `HEALTH_FAILS` | `3` | Failed probes before the browser is restarted |
| `RECYCLE_AFTER` | `300` | Restart the browser after this many requests |

## API

`POST /cloudflare` with `Content-Type: application/json`. The `mode` field selects the mode.

Every mode accepts `timeout` (ms, max 180000) and `proxy`.

### Proxy per request

`proxy` can be a URL string such as `http://user:pass@host:port`, or an object `{ "server": "http://host:port", "username": "...", "password": "..." }`. The request runs in its own isolated browser context, so the proxy applies only to that request and nothing leaks between requests. Headers `X-Proxy-Server`, `X-Proxy-Username` and `X-Proxy-Password` work too.

Requests without `proxy` use the warm page pool and are the fastest.

### turnstile

```json
{ "mode": "turnstile", "url": "https://example.com/page", "sitekey": "0x4AAAAAAA...", "action": "login", "cdata": "optional" }
```

`action`, `cdata`: optional. Some sites bind the Turnstile solve to these; pass whatever the page's own widget config uses, or the resulting token is rejected.

Response: `{ "code": 200, "token": "...", "elapsed": "9.80s" }`

Shortcut: `POST /turnstile` with `{ "siteurl": "...", "sitekey": "..." }` (also accepts `url`/`domain` and `siteKey`) does the same solve and returns just `{ "code": 200, "token": "...", "elapsed": "..." }`, for callers that expect a dedicated endpoint instead of the `/cloudflare` + `mode` wrapper.

### iuam

`url` must be a full URL (the browser navigates to it), for example the exact endpoint you are going to call.

```json
{ "mode": "iuam", "url": "https://example.com/some/path" }
```

Response: `{ "code": 200, "cf_clearance": "...", "user_agent": "...", "cookies": [...], "elapsed": "6.30s" }`

Results are cached per request body for 30 minutes. Send `ttl` (ms) to change that. A cached response has `"cached": true`.

Use the returned `user_agent` for the requests you send with the cookie. `cf_clearance` is bound to the IP and the user agent.

### browse

```json
{
  "mode": "browse",
  "url": "https://example.com/",
  "referer": "https://google.com/",
  "waitMs": 500,
  "afterMs": 0,
  "html": 20000,
  "script": "return document.title"
}
```

| Field | Description |
| :--- | :--- |
| `url` | Page to open (required) |
| `referer` | Optional referer for the navigation |
| `waitMs` | Extra wait after the challenge is passed, up to 30000 |
| `script` | Body of an async function that runs in the page and returns a string |
| `afterMs` | Wait after the script, up to 30000 |
| `html` | If set, returns the first N characters of the final HTML |
| `allCookies` | `true` returns every cookie in the browser, not only those of the visited hosts. Default returns only cookies for the hosts that were navigated (final URL and redirects) |
| `fullCookies` | `true` returns complete cookie objects (`name`, `value`, `domain`, `path`, `expires`, `httpOnly`, `secure`, `sameSite`). Without it values are cut to 80 characters |

Response: `nav` (navigation statuses), `result`, `script_error`, `final_url`, `title`, `user_agent`, `cookies`, and `html` when requested.

If the page navigates by itself while your script runs, the script fails with `Execution context was destroyed`. Open the page first with a trivial script, then call again.

### recaptcha

```json
{ "mode": "recaptcha", "url": "https://example.com/page", "sitekey": "6Lc...", "action": "homepage" }
```

Navigates to `url` for real (not a synthetic host page — reCAPTCHA v3 is score-based and reads real page context). If `grecaptcha` isn't already on the page, it's injected. `action` defaults to `"verify"`.

Response: `{ "code": 200, "token": "...", "elapsed": "2.71s" }`

### awswaf

```json
{ "mode": "awswaf", "url": "https://example.com/protected", "timeout": 30000 }
```

Navigates to `url` and polls the cookie jar, scoped to that page's own host, for the `aws-waf-token` cookie the challenge script sets once it clears.

Response: `{ "code": 200, "token": "...", "cookie": "aws-waf-token=...", "user_agent": "...", "url": "...", "elapsed": "4.20s" }`

### submit

```json
{
  "mode": "submit",
  "url": "https://example.com/page-with-a-form",
  "formSelector": "form#go-link",
  "fields": { "extra_field": "value" },
  "waitMs": 1000,
  "retries": 3
}
```

Generalizes the pattern first proven on `ouo.io`: instead of extracting cookies/tokens and POSTing from an external HTTP client (which can mismatch Cloudflare's TLS/UA fingerprint), this finds the form in the page, builds `FormData` from it (your `fields` override or add to whatever the form already has), and runs `fetch()` **inside the page** so the request is indistinguishable from a real submit.

| Field | Description |
| :--- | :--- |
| `formSelector` | CSS selector for the form, default `"form"` (first form on the page) |
| `fields` | Values to set on top of the form's own inputs |
| `method` | Override the form's own method |
| `headers` | Extra headers merged into the fetch (defaults already include `X-Requested-With`) |
| `waitMs` | Wait after page load before building/submitting, default `1000`, max `30000`. Useful when the page redirects itself shortly after loading |
| `retries` | If the page navigates while the script runs (`Execution context was destroyed`), retry up to this many times, default `3` |

Response: `{ "code": 200, "status": 200, "ok": true, "url": "...", "text": "...", "json": {...}, "final_url": "...", "title": "..." }`. If no form matches, `error` is set instead.

### FlareSolverr-compatible endpoint

`POST /v1` accepts `{"cmd":"request.get","url":"...","maxTimeout":60000,"proxy":{...}}` and answers in the FlareSolverr shape (`solution.response`, `solution.cookies`, `solution.userAgent`, `solution.url`). Only `request.get` is supported. Tools written for FlareSolverr or Byparr can point at this server unchanged.

### Errors

| Code | Meaning |
| :--- | :--- |
| `400` | Missing or invalid parameters |
| `401` | Wrong `authToken` |
| `429` | Queue full or wait for a free slot timed out |
| `500` | Solve failed |
| `504` | Hard deadline exceeded |

## Credit

Upgraded version of the original CANTARELLA Solver: https://github.com/abhinai2244/cf-bypass

`recaptcha` and `awswaf` are ported from [cv3inx/turnstile-solver](https://github.com/cv3inx/turnstile-solver) (MIT).
