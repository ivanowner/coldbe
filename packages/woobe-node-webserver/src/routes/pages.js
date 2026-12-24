/**
 * Static, self-contained pages served by the webserver.
 * No user input is ever rendered into these pages.
 */

const STYLE = `
    :root { color-scheme: light dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0; min-height: 100vh; display: flex; flex-direction: column;
      font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
      background: #0f172a; color: #e2e8f0;
    }
    header { display: flex; align-items: center; justify-content: space-between;
      padding: .9rem 1.5rem; border-bottom: 1px solid #1e293b; }
    header .brand { font-weight: 600; }
    nav a { color: #93c5fd; text-decoration: none; margin-left: 1rem; font-size: .95rem; }
    nav a:hover { text-decoration: underline; }
    main { flex: 1; display: flex; align-items: center; justify-content: center; padding: 2rem; }
    .card { max-width: 40rem; width: 100%; background: #1e293b; border: 1px solid #334155;
      border-radius: .75rem; padding: 1.75rem; }
    h1 { font-size: 1.3rem; margin: 0 0 .75rem; }
    p, li { line-height: 1.6; }
    code { background: #0f172a; padding: .15rem .4rem; border-radius: .25rem; }
    .badge { display: inline-block; padding: .15rem .6rem; border-radius: 999px;
      border: 1px solid #475569; font-size: .8rem; letter-spacing: .04em; }
    form { display: flex; flex-direction: column; gap: 1rem; margin-top: 1rem; }
    label { display: flex; flex-direction: column; gap: .35rem; font-size: .9rem; }
    input[type=text], input[type=password], input[type=file] {
      padding: .6rem .75rem; border-radius: .5rem; border: 1px solid #475569;
      background: #0f172a; color: #e2e8f0; font-size: .95rem;
    }
    button { padding: .65rem 1rem; border-radius: .5rem; border: 0; cursor: pointer;
      background: #2563eb; color: #fff; font-size: .95rem; font-weight: 600; }
    button:hover { background: #1d4ed8; }
    .note { margin-top: 1.25rem; font-size: .85rem; color: #94a3b8; }
    .error { color: #fca5a5; }
`;

function page({ title, body }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>${title}</title>
  <style>${STYLE}</style>
</head>
<body>
  <header>
    <span class="brand">Woobe Node Webserver</span>
    <nav>
      <a href="/">Home</a>
      <a href="/tools">Tools</a>
    </nav>
  </header>
  <main>
    ${body}
  </main>
</body>
</html>
`;
}

/** @returns {string} */
export function renderStatusPage() {
  const now = new Date().toISOString();
  return page({
    title: 'Woobe Node Webserver — experimental',
    body: `
    <div class="card">
      <span class="badge">experimental</span>
      <h1>Status</h1>
      <p>This server is a self-contained Node process: loopback only, single locked port, no third-party dependencies, no Python involved.</p>
      <p>Liveness: <code>/healthz</code> &middot; Readiness: <code>/readyz</code></p>
      <p>Server time: <code>${now}</code></p>
    </div>`,
  });
}

/**
 * Handle `GET /`.
 * @param {import('node:http').IncomingMessage} _req
 * @param {import('node:http').ServerResponse} res
 */
export function handleRoot(_req, res) {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(renderStatusPage());
}

/**
 * @param {{ authenticated: boolean, error?: string }} [options]
 * @returns {string}
 */
export function renderLoginPage({ authenticated = false, error = '' } = {}) {
  const errorBlock = error
    ? `<p class="error" style="margin:0">${error}</p>`
    : '';
  return page({
    title: 'Sign in — Woobe Node Webserver',
    body: `
    <div class="card">
      <h1>Sign in</h1>
      ${errorBlock}
      <p class="note" style="margin-top:0">Credentials are verified against a cryptographic secret store configured from the terminal. Sessions are bound to this device's machine ID.</p>
      <form method="post" action="/login">
        <label>Email
          <input type="text" name="email" autocomplete="username" required>
        </label>
        <label>Password
          <input type="password" name="password" autocomplete="current-password" required>
        </label>
        <button type="submit">Sign in</button>
      </form>
    </div>`,
  });
}

/** @returns {string} */
export function renderToolsPage() {
  return page({
    title: 'Tools — Woobe Node Webserver',
    body: `
    <div class="card">
      <h1>Tools</h1>
      <p>Local APK signing. Files are processed in a private temp directory and removed immediately after signing.</p>

      <h2>APK Signer</h2>
      <form method="post" action="/tools/apk-sign" enctype="multipart/form-data">
        <label>APK file (.apk)
          <input type="file" name="apk" accept=".apk" required>
        </label>
        <label>Keystore (.jks / .p12 / .keystore)
          <input type="file" name="keystore" accept=".jks,.p12,.keystore,.ks" required>
        </label>
        <label>Keystore password
          <input type="password" name="ksPassword" required>
        </label>
        <label>Key alias (optional)
          <input type="text" name="ksAlias">
        </label>
        <button type="submit">Sign APK</button>
      </form>
      <p class="note">Requires the <code>apksigner</code> binary on this device
      (Termux: <code>pkg install apksigner</code>; <code>zipalign</code> is used automatically when present).
      The keystore password is passed to the signer through an isolated environment variable — never on the command line.</p>
    </div>`,
  });
}
