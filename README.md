# cf-solver

Self-hosted Cloudflare solver. One HTTP endpoint, three modes, real Chromium behind it.

- `turnstile` returns a Turnstile token for a site key.
- `iuam` passes the "Just a moment..." page and returns `cf_clearance` with the matching user agent.
- `browse` opens a page in the real browser, passes any challenge, optionally runs your JavaScript in the page, and returns the result with the cookies.

Built on Bun, rebrowser-puppeteer and Xvfb. A small pool of pre-warmed pages keeps the first request fast, and `iuam` results are cached in memory.

## Run

Docker:

```bash
docker build -t cf-solver .
docker run -d --name cf-solver --restart unless-stopped -p 8742:8742 --tmpfs /tmp:rw,exec,size=1g cf-solver
```

Local (needs Bun and Chromium):

```bash
bun install
bun start
```

Health check: `GET /` returns `{"status":"running", ...}`.

### Environment variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `8742` | Server port |
| `AUTH_TOKEN` | none | If set, every request must send the same value as `authToken` in the body |
| `BROWSER_LIMIT` | `20` | Max concurrent pages |
| `TIMEOUT` | `60000` | Solve timeout in ms |
| `PAGE_POOL_SIZE` | `3` | Pages kept warm |

## API

`POST /cloudflare` with `Content-Type: application/json`. The `mode` field selects the mode.

### turnstile

```json
{ "mode": "turnstile", "url": "https://example.com/page", "sitekey": "0x4AAAAAAA..." }
```

Response: `{ "code": 200, "token": "...", "elapsed": "9.80s" }`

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

Response: `nav` (navigation statuses), `result`, `script_error`, `final_url`, `title`, `cookies` (values are cut to 80 characters), and `html` when requested.

If the page navigates by itself while your script runs, the script fails with `Execution context was destroyed`. Open the page first with a trivial script, then call again.

### Errors

| Code | Meaning |
| :--- | :--- |
| `400` | Missing or invalid parameters |
| `401` | Wrong `authToken` |
| `429` | Browser limit reached |
| `500` | Solve failed or timed out |

## Test

```bash
bun src/tests/test.ts
```

## Credit

Upgraded version of the original CANTARELLA Solver: https://github.com/abhinai2244/cf-bypass
