// test/helpers/sign-in.ts: signs a test user in the SAME way Claude does, and returns
// their access token. Every step goes through our real Worker:
//
//   1. register a test app (Dynamic Client Registration)
//   2. /oauth2/authorize            -> redirected to /login with a signed query
//   3. sign up with email+password  -> redirected to /consent
//   4. accept on the consent page   -> redirected back to the app with a code
//   5. swap the code for a token    -> the access token the app sends to /mcp
//
// PKCE (the code_verifier / code_challenge pair) proves that whoever swaps the code
// is the same app that started the sign-in.
import { env, exports } from "cloudflare:workers";
import { expect } from "vitest";

const REDIRECT_URI = "http://127.0.0.1:9999/callback"; // a pretend app address, never opened

const base = () => env.BETTER_AUTH_URL.replace(/\/$/, "");

// Keeps only the parameters Better Auth signed (the same thing src/pages.ts does in the browser).
function signedQuery(url: string): string {
  const params = new URL(url, base()).searchParams;
  const signed = new Set(params.getAll("ba_param"));
  const out = new URLSearchParams();
  for (const [k, v] of params) if (k === "sig" || k === "ba_param" || signed.has(k)) out.append(k, v);
  return out.toString();
}

const toBase64Url = (bytes: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  return exports.default.fetch(new Request(base() + path, { redirect: "manual", ...init }));
}

async function postJson(path: string, body: unknown, cookie?: string) {
  const headers: Record<string, string> = { "content-type": "application/json", origin: base() };
  if (cookie) headers.cookie = cookie;
  const res = await call(path, { method: "POST", headers, body: JSON.stringify(body) });
  return { res, json: (await res.json()) as Record<string, any> };
}

export type TestUser = { token: string; userId: string; orgId: string };

// `forOurServer: false` leaves out the `resource` parameter, so the token is NOT made for
// our /mcp (no audience). The security tests use that to check /mcp refuses such tokens.
export async function signUpAndGetToken(
  email: string,
  name = email.split("@")[0],
  { forOurServer = true }: { forOurServer?: boolean } = {},
): Promise<TestUser> {
  // 1. Register a test app.
  const reg = await postJson("/api/auth/oauth2/register", {
    client_name: "Test app",
    redirect_uris: [REDIRECT_URI],
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    application_type: "native",
  });
  expect(reg.res.status, JSON.stringify(reg.json)).toBe(201); // 201 Created
  const clientId = reg.json.client_id as string;

  // 2. Start the sign-in.
  const verifier = toBase64Url(crypto.getRandomValues(new Uint8Array(32)).buffer);
  const challenge = toBase64Url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const authorize = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    scope: "openid profile email offline_access",
    state: "test",
    code_challenge: challenge,
    code_challenge_method: "S256",
    ...(forOurServer ? { resource: `${base()}/mcp` } : {}),
  });
  const toLogin = await call(`/api/auth/oauth2/authorize?${authorize}`);
  const loginUrl = toLogin.headers.get("location")!;
  expect(loginUrl).toContain("/login");

  // 3. Create the account. Better Auth answers with the session cookie and the next page.
  const signUp = await postJson("/api/auth/sign-up/email", {
    name,
    email,
    password: "test-password-123",
    oauth_query: signedQuery(loginUrl),
  });
  expect(signUp.res.status, JSON.stringify(signUp.json)).toBe(200);
  const cookie = signUp.res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  expect(signUp.json.url).toContain("/consent");

  // 4. Allow.
  const consent = await postJson("/api/auth/oauth2/consent", { accept: true, oauth_query: signedQuery(signUp.json.url) }, cookie);
  expect(consent.res.status, JSON.stringify(consent.json)).toBe(200);
  const code = new URL(consent.json.url).searchParams.get("code")!;

  // 5. Swap the code for a token.
  const tokenRes = await call("/api/auth/oauth2/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      code_verifier: verifier,
      redirect_uri: REDIRECT_URI,
      ...(forOurServer ? { resource: `${base()}/mcp` } : {}),
    }),
  });
  const tokenJson = (await tokenRes.json()) as Record<string, any>;
  expect(tokenRes.status, JSON.stringify(tokenJson)).toBe(200);

  if (!forOurServer) return { token: tokenJson.access_token, userId: "", orgId: "" };

  // Read the token's claims (the middle part of the JWT) to learn the user and company ids.
  const claims = JSON.parse(atob(tokenJson.access_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
  return { token: tokenJson.access_token, userId: claims.sub, orgId: claims.org_id };
}
