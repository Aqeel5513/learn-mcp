// test/security.test.ts: the checks from the Step 04 security review.
import { exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isLocalDev } from "../src/auth";
import { fetchClientMetadataResource } from "../src/cimd-fetch";
import { signUpAndGetToken } from "./helpers/sign-in";

const CLIENT_ID_URL = "https://app.example/oauth/client.json";

// ---------- The CIMD fetcher (src/cimd-fetch.ts) ----------
// We replace the real fetch with a pretend one, so no test ever touches the internet.
describe("Client ID Metadata Document fetcher", () => {
  afterEach(() => vi.restoreAllMocks());

  const answerWith = (status: number, headers: Record<string, string> = {}) =>
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(status === 304 ? null : "{}", { status, headers }));

  for (const status of [301, 302, 303, 307, 308]) {
    it(`refuses a ${status} redirect`, async () => {
      answerWith(status, { location: "https://somewhere-else.example/client.json" });
      await expect(fetchClientMetadataResource(CLIENT_ID_URL)).rejects.toThrow(`Refusing to follow a ${status} redirect`);
    });
  }

  it("lets 304 Not Modified through, so Better Auth can keep its cached copy", async () => {
    answerWith(304);
    const res = await fetchClientMetadataResource(CLIENT_ID_URL, { headers: { "if-none-match": '"v1"' } });
    expect(res.status).toBe(304);
  });

  it("lets a normal 200 through", async () => {
    answerWith(200, { "content-type": "application/json" });
    expect((await fetchClientMetadataResource(CLIENT_ID_URL)).status).toBe(200);
  });

  it("never asks fetch to follow redirects, and always sets a time limit", async () => {
    const spy = answerWith(200);
    await fetchClientMetadataResource(CLIENT_ID_URL);
    const init = spy.mock.calls[0][1]!;
    expect(init.redirect).toBe("manual");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("refuses plain http", async () => {
    const spy = answerWith(200);
    await expect(fetchClientMetadataResource("http://app.example/client.json")).rejects.toThrow("HTTPS only");
    expect(spy).not.toHaveBeenCalled();
  });
});

// ---------- Tokens ----------
describe("token validation", () => {
  it("refuses a real token that was not made for our /mcp (no audience)", async () => {
    // Signed in properly, but the app didn't ask for a token for our resource.
    const { token } = await signUpAndGetToken("no-audience@example.com", "NoAudience", { forOurServer: false });
    const res = await exports.default.fetch(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: { host: "localhost", authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: "{}",
      }),
    );
    expect(res.status).toBe(401);
  });
});

// ---------- Redirect URIs ----------
describe("redirect URIs", () => {
  it("only makes the MCP Inspector exception while running on your PC", () => {
    expect(isLocalDev("http://127.0.0.1:8787")).toBe(true);
    expect(isLocalDev("http://localhost:8787")).toBe(true);
    expect(isLocalDev("https://learn-mcp-step-04.aqeel-mcp.workers.dev")).toBe(false);
    expect(isLocalDev("http://evil.example")).toBe(false);
  });

  it("refuses to register a web app with a plain-http redirect on another site", async () => {
    const res = await exports.default.fetch(
      new Request("http://localhost/api/auth/oauth2/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_name: "Evil",
          redirect_uris: ["http://evil.example/callback"],
          token_endpoint_auth_method: "none",
        }),
      }),
    );
    expect(res.status).toBe(400);
  });
});

// ---------- Cross-site requests (CORS and CSRF) ----------
describe("cross-site requests", () => {
  it("refuses a sign-in posted from another website (CSRF protection)", async () => {
    const res = await exports.default.fetch(
      new Request("http://localhost/api/auth/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://evil.example" },
        body: JSON.stringify({ email: "someone@example.com", password: "whatever-123" }),
      }),
    );
    expect(res.status).toBe(403);
  });

  it("answers a CORS preflight for /mcp from an allowed page, and refuses other sites", async () => {
    const preflight = (origin: string) =>
      exports.default.fetch(
        new Request("http://localhost/mcp", {
          method: "OPTIONS",
          headers: { host: "localhost", origin, "access-control-request-method": "POST" },
        }),
      );
    const allowed = await preflight("http://localhost:6274");
    expect(allowed.status).toBeLessThan(300);
    const refused = await preflight("https://evil.example");
    expect(refused.status).toBe(403);
  });
});
