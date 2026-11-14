# Docs QA server (dev only)

Serves the production web build at `/app/` and answers `/api/v1/docs/**` (REST, SSE events, page-room
WebSockets, attachment uploads) from the in-memory `FakeDocsServer` and its area fakes, seeded with demo data.
Everything else (`/auth/**`, `/api/v1/**`, `/readyz`, …) is proxied to the real Omega Star server, with
`Location` and `Set-Cookie` rewritten, so the SSO session stays on the QA origin.

Dev only, never shipped: it lives under `src/` but nothing imports it (`server.mjs`, `seed.mjs` are plain Node
ESM; tsc skips `.mjs`). The web build doesn't include it: `grep -rl '__qa/health' dist-web` finds nothing.

```sh
cd client/app
timeout 900 npm run build:web                      # dist-web/
mkdir -p /tmp/os-docs-app-qa
setsid timeout 7200 node src/docs/dev/qa/server.mjs --port 5373 > /tmp/os-docs-app-qa/server.log 2>&1 &
```

Options: `--dist dist-web`, `--upstream http://localhost:5360`, `--seed demo|big` (`big` adds 10,000 ENG pages).
Sign in: open http://localhost:5373/auth/login?next=/app/docs (dev sign-in as dev@exowatt.com).
`GET /__qa/health` lists the spaces and deep-link ids (root, restricted, detached, inline thread, every block).
Each request is logged to stdout as `METHOD path status ms`.
QA hooks (POST, JSON body with `page`): `/__qa/type {text, cps, para}` types as a peer; `/__qa/drop {count}` refuses
the next socket writes (not applied); `/__qa/kick {code, reason}` closes the room (e.g. 1008 `room_update_unsupported`);
`/__qa/replica` keeps a peer copy of the doc as it is now; `/__qa/remove {text}` has that peer delete the paragraph
holding `text` (a removal concurrent with everything typed since the replica).

Seed (`demo`): spaces ENG, OPS, HR and `~dev` (the dev person's personal space); about 25 ENG pages in a 3-level tree,
a restricted page, a detached page, comments (with an inline thread on "System overview"), notifications,
3 templates, 2 trashed pages, stars and recents. Ids are deterministic (`0190a000-0000-7000-8000-…`), so deep links
survive restarts; edits live in memory only and are lost when the server stops.

Stop it with `kill <pid>` (the `timeout` PID). Never point `--upstream` at production.
