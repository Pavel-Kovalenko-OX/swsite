# swsite

A small installable web app (PWA) whose **service worker answers page loads**. It is a repeatable target for crawlers
that drive Chrome.

When a service worker answers a navigation, Chrome raises no `Fetch.requestPaused` event on the page for that document.
A crawler that takes the page's response from request interception then sees no response at all and may drop the page. The
worker is installed by the first visit, usually the login, so every page after the login is affected.

Python standard library only, no build step, no outside requests. The data is made up and read-only.

## Run

```bash
python3 -I server.py                    # http://127.0.0.1:8220/, demo / demo-password
python3 -I server.py --worker token     # another worker, see below
```

| `--worker` | Page loads | API calls |
|---|---|---|
| `cache` (default) | answered by the worker from its cache, and so are `app.js` and `app.css` | untouched |
| `network` | answered by the worker with its own fetch | untouched |
| `token` | untouched | the worker adds the auth token; **without the worker they get 401** |
| `ignore` | untouched | untouched |
| `none` | no worker | untouched |

`cache` and `network` show the problem. `token` checks a fix: a crawler that always bypasses service workers loses the
API calls there.

Service workers need HTTPS or localhost. Behind a TLS proxy, send `X-Forwarded-Proto: https` so that the session cookie is
marked `Secure`. Set `SWSITE_USER` and `SWSITE_PASSWORD` for any instance that others can reach.

## What is in it

- `/login`: the sign-in form. After it, a menu with seven screens; `/orders` links to eight order pages.
- The dashboard lists five saved views: links with raw quotes, spaces, angle brackets or a non-ASCII letter in the query, as in
  `/orders?filters=%7B"status"%3A%5B"new"%5D%7D`. Chrome percent-encodes those, so a crawler that compares the URL it asked for
  with the URL Chrome requested as text loses the page.
- Every URL serves the same shell. Each screen calls one API endpoint of its own, so an endpoint is reached only by
  opening its screen.
- `requests.log` (`--log`): one JSON line per request that reached the server, with `Sec-Fetch-Mode` and whether the
  worker sent it. No credentials, cookies or bodies.

## Score a crawl

`truth.json` lists the 15 pages, the 15 API endpoints behind them and the five saved views.

```bash
# Chrome with remote debugging, signed in to the app in one tab
katana -u http://127.0.0.1:8220/dashboard -hl -cwu 127.0.0.1:9333 -noi -xhr -d 3 -jsonl -o out.jsonl
python3 -I score.py out.jsonl
```
