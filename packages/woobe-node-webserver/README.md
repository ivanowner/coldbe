# @woobe/node-webserver (experimental)

> **Experimental.** API and behavior may change without notice. Not for
> production use yet.

A small, dependency-free Node.js webserver built for a **localhost-only,
strict-security** workflow.

**Deliberately Python-free.** This webserver is a self-contained Node process.
No Python process, script, package or integration is involved anywhere — the
two languages build different kinds of agents, and this one stays on the
disciplined Node side with zero third-party dependencies (nothing is fetched
from any package registry, so there is no npm supply-chain surface to attack).

## What it provides

- **Loopback only.** Binds to `127.0.0.1` (or `::1`/`localhost`) by default.
  Binding any other interface is rejected at startup unless you explicitly
  opt in with `WOOBE_NODE_ALLOW_NON_LOCAL=true`.
- **Single locked port.** Defaults to **7070** — one entry point for
  everything, overridable only via validated configuration.
- **Crypto-bound login.** The login secret (email + password) is configured
  from a **terminal prompt with echo off** and stored only as a salted scrypt
  hash (`src/auth/secret-store.js`) — never plaintext, never a reversible
  openssl-style vault. Verification is a timing-safe cryptographic check, not
  a string compare.
- **Device lock.** A single **machine ID** and a single **email** are locked
  to this device. Sessions are bound to both; a machine-ID change invalidates
  every session.
- **Tools menu — APK signer.** A local web tool to sign APKs with the
  `apksigner` binary (no npm packages, no network).
- **Autostart refusal.** The server refuses to start if crontab entries,
  watchdogs, boot scripts or profile `source` lines reference it. It is
  started explicitly, and only then.
- **Strict security pipeline:** Host-header allowlist (anti DNS-rebinding),
  security headers on every response, per-route method allowlist, hard
  request-body caps, per-client rate limiting, login brute-force limiting,
  and minimal JSON logging that never logs bodies, headers or passwords.

## Quick start

Requires Node.js 22+.

```sh
cd packages/woobe-node-webserver
npm start            # node src/index.js
# or with a .env file (see .env.example):
cp .env.example .env
npm run start:env
```

On first start, configure the login from the terminal:

```
Configure login email: owner@example.com
Configure login password: ********
Confirm login password: ********
```

Then open <http://127.0.0.1:7070>. Sign in at `/login` with the credentials
you just entered; the Tools menu is at `/tools`.

### Endpoints

| Path             | Method        | Access        | Purpose |
| ---------------- | ------------- | ------------- | ------- |
| `/`              | GET/HEAD      | public        | Status page with navigation |
| `/healthz`       | GET/HEAD      | public        | Liveness probe (`{"status":"ok"}`) |
| `/readyz`        | GET/HEAD      | public        | Readiness probe (`{"status":"ready"}`) |
| `/login`         | GET/POST      | public        | Sign-in page / credential verification |
| `/logout`        | POST          | session       | Destroy the session |
| `/tools`         | GET/HEAD      | session       | Tools menu (APK signer) |
| `/tools/apk-sign`| POST          | session       | Sign an APK (multipart upload) |

## Login and secret store

- The password is captured from the terminal with **echo disabled** (raw
  mode masking). It is never stored, logged or passed as an environment
  variable in plaintext.
- The store keeps only `{ email, salt, scrypt hash, machineId }` in
  `<stateDir>/login.json` with mode `0600` (directory `0700`).
- Change or rotate the login any time:

```sh
npm run signin
```

- Sessions are opaque random tokens, held **in memory only**, sent as an
  `HttpOnly; SameSite=Strict` cookie (or `Authorization: Bearer` for scripts),
  and bound to the locked machine ID. If the machine ID changes, every
  session is rejected.
- Sign-in attempts are brute-force limited (default 10 per 15 minutes per
  client). Failed attempts return a generic message — the email cannot be
  enumerated.

## Tools — APK signer

The Tools menu signs APKs with the local `apksigner` binary:

1. Upload the APK and the keystore (`.jks` / `.p12` / `.keystore` / `.ks`).
2. Enter the keystore password and (optionally) the key alias.
3. Download the signed APK.

- `zipalign` is used automatically when present (recommended).
- The keystore password is handed to the signer through an **isolated child
  environment variable**, never on the command line, and every signer output
  is scrubbed of the password before it is shown.
- All uploads are spooled to a private temp directory (`0700`, files
  `0600`) that is removed in all cases — on success and on failure.
- Requires `apksigner` on the device. On Termux: `pkg install apksigner`
  (and `pkg install zipalign`). The endpoint returns a clear install
  instruction if the binary is missing.
- Uploads are capped by `WOOBE_NODE_TOOLS_MAX_MB` (default 256).

## Autostart refusal

This server does **not** run under automatic activation. At startup it scans
and refuses to start when any of the following reference the package:

- `crontab` entries
- watchdog processes
- Termux boot scripts (`~/.termux/boot/`)
- systemd user units (`~/.config/systemd/user/`)
- `source` lines in shell profiles (`.bashrc`, `.profile`, `.zshrc`, …)

Start it explicitly with `npm start` / `npm run start:env`. Removal of the
offending entry is required before the server will run.

## Configuration

All configuration comes from environment variables (optionally via a `.env`
file — see `.env.example`). Defaults are the locked local-only values:

| Variable                       | Default     | Description |
| ----------------------------- | ----------- | ----------- |
| `WOOBE_NODE_HOST`             | `127.0.0.1` | Bind address. Loopback only unless opt-in flag is set. |
| `WOOBE_NODE_PORT`             | `7070`      | The single locked default port. |
| `WOOBE_NODE_ALLOW_NON_LOCAL`  | `false`     | **Exception**: required to bind a non-loopback interface. |
| `WOOBE_NODE_RATE_LIMIT_PER_MINUTE` | `120`  | Per-client sliding-window request cap. |
| `WOOBE_NODE_BODY_LIMIT_BYTES` | `16384`     | Hard cap for regular request bodies. |
| `WOOBE_NODE_LOG_LEVEL`        | `info`      | `error` \| `warn` \| `info` \| `debug`. |
| `WOOBE_NODE_SESSION_TTL_MINUTES` | `480`    | Session lifetime. |
| `WOOBE_NODE_LOGIN_ATTEMPTS_PER_WINDOW` | `10` | Sign-in attempts per window. |
| `WOOBE_NODE_LOGIN_WINDOW_MINUTES` | `15`    | Sign-in attempt window. |
| `WOOBE_NODE_TOOLS_MAX_MB`     | `256`       | Upload cap for the tools endpoint. |
| `WOOBE_NODE_SIGNER_TIMEOUT_SECONDS` | `180` | APK signer subprocess timeout. |
| `WOOBE_NODE_APKSIGNER_PATH`   | (PATH)      | Optional explicit apksigner path. |
| `WOOBE_NODE_STATE_DIR`        | `.state`    | Where the secret store and machine ID live. |

Invalid configuration fails fast at startup with a clear message and a
non-zero exit.

## Security model

The server applies this pipeline to every request, outermost first:

1. **Host header allowlist** — only loopback hosts are answered
   (`127.0.0.1`, `localhost`, `::1`). Others get `421`.
2. **Body size cap** — per-route caps; oversized requests are rejected
   with `413`.
3. **Rate limit** — per-client sliding window; excess gets `429` with
   `Retry-After`. Sign-in has its own brute-force limiter.
4. **Method allowlist** — `GET`, `HEAD`, `OPTIONS` everywhere; `POST` only
   on `/login`, `/logout`, `/tools/apk-sign`. Others get `405` + `Allow`.
5. **Authentication** — protected routes require a session bound to the
   locked machine ID (`302` to `/login` for pages, `401` for API calls).
6. **Exact routing** — unknown paths get a plain `404`; no directory listing,
   no stack traces, no internal details.
7. **Security headers** on every response: `X-Content-Type-Options: nosniff`,
   `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`,
   `Cache-Control: no-store`, strict `Content-Security-Policy`,
   `Cross-Origin-*` isolation headers. No `X-Powered-By`.

Logs are JSON, level-gated, and never include request bodies, headers,
cookies or passwords.

## Layout

```
src/
  index.js               entry: autostart guard -> secret store -> start -> shutdown
  server.js              HTTP server wiring
  app.js                 request pipeline (guards -> auth -> routing)
  config.js              strict configuration + validation
  auth/
    machine-id.js        device machine-ID resolution + lock
    secret-store.js      salted scrypt secret store (terminal-configured)
    session.js           in-memory bound sessions
    prompt.js            terminal prompts (echo off for secrets)
  policy/
    autostart-guard.js   crontab/watchdog/boot/profile refusal scan
  security/
    headers.js           security response headers
    host-guard.js        Host header allowlist
    rate-limit.js        in-memory sliding-window limiter
    multipart.js         streaming multipart/form-data parser
  routes/
    pages.js             status / login / tools pages
    health.js            health endpoints
    auth.js              sign-in, sign-out
    tools.js             tools menu + APK sign endpoint
    apk-signer.js        apksigner orchestration (isolated env, temp dirs)
scripts/
  termux-setup.sh        Termux (ARM64) non-root setup
  termux-start.sh        Termux non-root start
  signin.js              configure/rotate the login secret store
  keygen.sh              replacement key kit (keysign device)
keys/                    gitignored local key material
test/                    node:test suite (npm test)
```

## Running on Termux (ARM64, non-root)

The server is pure Node.js with no privileged requirements — port 7070 is
unprivileged, and nothing needs root. On Termux:

```sh
bash scripts/termux-setup.sh   # installs Node via pkg, npm install, .env
bash scripts/termux-start.sh   # starts the webserver (127.0.0.1:7070)
npm run signin                 # configure/rotate the login secret store
pkg install apksigner zipalign # enable the APK signer tool
```

## Key kit (keysign device replacement)

If a keysign device was lost, generate a replacement ed25519 keypair and
deploy it to the remote:

```sh
bash scripts/keygen.sh
ssh-copy-id -i keys/ssh_ed25519.pub user@remote-host
```

`keys/` is gitignored. See [`keys/README.md`](keys/README.md) for the
deployment and rotation checklist.

## Tests

```sh
npm test        # node --test
```

The suite covers configuration validation, the Host-header guard, method and
routing behavior, the body cap, the rate limit, the security headers,
the multipart parser, the secret store, session/machine-ID binding, the
login flow, the autostart refusal policy, and a Python-free guard that
enforces this package contains no Python code or tooling.
