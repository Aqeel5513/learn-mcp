// src/pages.ts: the two small web pages people see while connecting the server.
//
// Better Auth has no ready-made screens, so we write two plain HTML pages:
// - /login:   sign in, or create an account, with an email and a password
// - /consent: "Allow <app name> to use your sales data?"
//
// How a page continues the OAuth flow: Better Auth sends the person here with a
// SIGNED query string (it ends in &sig=...). The page sends that query back as
// `oauth_query` with the form. Better Auth checks the signature, so nobody can
// tamper with which app or redirect URL the sign-in is for, then answers with
// { redirect: true, url } and the page goes to that url.

const STYLE = `
  body { font-family: system-ui, sans-serif; max-width: 380px; margin: 60px auto; padding: 0 16px; color: #222; }
  h1 { font-size: 1.4rem; }
  form { display: grid; gap: 10px; margin-bottom: 18px; }
  input, button { font: inherit; padding: 9px; border-radius: 6px; border: 1px solid #bbb; }
  button { background: #1f4fd1; color: white; border: none; cursor: pointer; }
  button.secondary { background: #eee; color: #222; }
  .error { color: #b00020; min-height: 1.2em; }
  .muted { color: #666; font-size: 0.9rem; }
`;

// Shared browser code: rebuild the signed query (only the parameters Better Auth
// signed, which are listed in ba_param), and post JSON to a Better Auth route.
const SCRIPT_HELPERS = `
  function signedOAuthQuery() {
    const params = new URLSearchParams(location.search);
    if (!params.has("sig")) return undefined;
    const signed = new Set(params.getAll("ba_param"));
    const out = new URLSearchParams();
    for (const [key, value] of params) {
      if (key === "sig" || key === "ba_param" || signed.has(key)) out.append(key, value);
    }
    return out.toString();
  }
  async function post(path, body) {
    const res = await fetch("/api/auth" + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...body, oauth_query: signedOAuthQuery() }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || data.error_description || "Something went wrong (" + res.status + ").");
    if (data.redirect && data.url) location.href = data.url;
    return data;
  }
  function showError(err) { document.getElementById("error").textContent = err.message; }
`;

const page = (title: string, body: string, script: string) =>
  new Response(
    `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title><style>${STYLE}</style></head>
<body>${body}<script>${SCRIPT_HELPERS}${script}</script></body>
</html>`,
    {
      headers: {
        "content-type": "text/html; charset=utf-8",
        // These pages must never be shown inside another site's frame (clickjacking).
        "x-frame-options": "DENY",
        "content-security-policy": "frame-ancestors 'none'",
        "cache-control": "no-store",
      },
    },
  );

export function loginPage(): Response {
  return page(
    "Sign in to Stockroom sales",
    `<h1>Sign in to Stockroom sales</h1>
     <form id="signin">
       <input name="email" type="email" placeholder="Email" required autocomplete="email">
       <input name="password" type="password" placeholder="Password" required autocomplete="current-password">
       <button>Sign in</button>
     </form>
     <p class="muted">New here? Create an account. You'll get your own company, with you as its admin.</p>
     <form id="signup">
       <input name="name" placeholder="Your name" required autocomplete="name">
       <input name="email" type="email" placeholder="Email" required autocomplete="email">
       <input name="password" type="password" placeholder="Password (8+ characters)" minlength="8" required autocomplete="new-password">
       <button class="secondary">Create account</button>
     </form>
     <p id="error" class="error"></p>`,
    `
    const values = (form) => Object.fromEntries(new FormData(form));
    document.getElementById("signin").addEventListener("submit", (e) => {
      e.preventDefault();
      post("/sign-in/email", values(e.target)).catch(showError);
    });
    document.getElementById("signup").addEventListener("submit", (e) => {
      e.preventDefault();
      post("/sign-up/email", values(e.target)).catch(showError);
    });
    `,
  );
}

export function consentPage(): Response {
  return page(
    "Allow access?",
    `<h1>Allow access?</h1>
     <p><b id="client">An app</b> wants to read your Stockroom sales data as you.</p>
     <p class="muted">After you answer, you'll be sent to: <b id="destination"></b><br>
       Only allow if you were connecting this server from that app just now.</p>
     <p class="muted">It asks for: <span id="scopes"></span></p>
     <form id="consent">
       <button name="accept" value="yes">Allow</button>
       <button name="accept" value="no" class="secondary">Deny</button>
     </form>
     <p id="error" class="error"></p>`,
    `
    const params = new URLSearchParams(location.search);
    document.getElementById("scopes").textContent = (params.get("scope") || "").split(" ").join(", ");
    // Show where the answer goes. Anyone can register an app with any name, so the
    // destination (for example claude.ai or chatgpt.com) is the part a person can trust.
    try { document.getElementById("destination").textContent = new URL(params.get("redirect_uri")).host; }
    catch { document.getElementById("destination").textContent = "(unknown)"; }
    // Show the app's name (textContent, never innerHTML: the name comes from the app).
    fetch("/api/auth/oauth2/public-client?client_id=" + encodeURIComponent(params.get("client_id") || ""))
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => { if (c && c.client_name) document.getElementById("client").textContent = c.client_name; })
      .catch(() => {});
    document.getElementById("consent").addEventListener("submit", (e) => {
      e.preventDefault();
      post("/oauth2/consent", { accept: e.submitter.value === "yes" }).catch(showError);
    });
    `,
  );
}
