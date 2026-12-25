// src/cimd-fetch.ts: how our server downloads a Client ID Metadata Document.
//
// When Claude or ChatGPT connects, its client_id is a URL, for example
// https://chatgpt.com/oauth/client.json. Better Auth's cimd() plugin downloads
// that small JSON file to learn the app's name and its allowed redirect URLs.
//
// Downloading a URL that someone else chose is risky, so this fetcher is strict:
// - HTTPS only.
// - Redirects are refused (301, 302, 303, 307, 308). A redirect could send our
//   server somewhere the client_id never named.
// - 304 Not Modified is allowed: Better Auth asks "has it changed?" with
//   If-None-Match, and 304 means "no, use your saved copy".
// - Five seconds at most, so a slow site can't hold a request open.
// Workers can only reach the public internet, so private addresses on our own
// network (the other big risk) aren't reachable from here anyway.

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const TIMEOUT_MS = 5000;

export async function fetchClientMetadataResource(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : input.toString());
  if (url.protocol !== "https:") {
    throw new Error(`Refusing to fetch client metadata over ${url.protocol} (HTTPS only).`);
  }

  const response = await fetch(url, {
    ...init,
    redirect: "manual", // never follow a redirect by ourselves
    signal: init?.signal ?? AbortSignal.timeout(TIMEOUT_MS),
  });

  if (REDIRECT_STATUSES.has(response.status)) {
    throw new Error(`Refusing to follow a ${response.status} redirect from ${url.origin}.`);
  }
  return response; // 200 (the document), 304 (not modified) or an error status
}
