// Clerk proves a login with a pass that lasts about a minute and is renewed in
// the background. Browsers slow that renewal down in tabs left open, and a slow
// connection delays it. The server can repair a late pass on a full page load,
// but not on a click between pages or a save (Server Action): it answers those
// as "signed out", so staff saw the login page although their login was fine.
//
// So Rulify's own requests first make sure the pass is current, and one that is
// still refused is sent once more with a new pass.

type ClerkSession = { getToken(options?: { skipCache?: boolean }): Promise<string | null> };

declare global {
  interface Window {
    __rulifySessionFetch?: boolean;
  }
}

/** Renewing never holds a request up for longer than this (e.g. offline). */
const RENEW_TIMEOUT_MS = 5_000;

const currentSession = () => (window as { Clerk?: { session?: ClerkSession | null } }).Clerk?.session ?? null;

/** Clerk reuses a pass that's still good, so this is instant most of the time. */
async function renewPass(force: boolean): Promise<boolean> {
  const session = currentSession();
  if (!session) return false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const token = await Promise.race([
      session.getToken(force ? { skipCache: true } : undefined),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), RENEW_TIMEOUT_MS);
      }),
    ]);
    return token !== null;
  } catch {
    return false; // The request itself then shows what's wrong.
  } finally {
    clearTimeout(timer);
  }
}

/** Page data, saves and the notification check: what proxy.ts asks a login for. */
function needsPass(input: RequestInfo | URL, init?: RequestInit) {
  // Next.js and Rulify pass an address, never a Request (whose body can't be sent twice).
  if (typeof input !== "string" && !(input instanceof URL)) return false;
  const url = new URL(input, window.location.href);
  if (url.origin !== window.location.origin) return false;
  if (url.pathname.startsWith("/api/")) return true;
  const headers = new Headers(init?.headers);
  return headers.has("rsc") || headers.has("next-action");
}

/**
 * Turned away by proxy.ts for having no valid pass. The page or save behind it
 * never ran, so sending it again can't record a sale twice.
 */
const refusedAtTheDoor = (response: Response) =>
  (response.status === 401 || response.status === 404) &&
  response.headers.get("x-clerk-auth-status") === "signed-out";

/** Only asks for something, so it can always be sent again (a save can't). */
const isRead = (init?: RequestInit) => (init?.method ?? "GET").toUpperCase() === "GET";

/**
 * A refused page click is redirected to Clerk's login site. The browser either
 * follows it there or, because that's another site, fails the request; so a
 * read that fails outright is also tried once more.
 */
const sentToLogin = (response: Response) =>
  response.redirected && new URL(response.url).origin !== window.location.origin;

export function keepSessionFresh() {
  if (window.__rulifySessionFetch) return;
  window.__rulifySessionFetch = true;
  const send = window.fetch.bind(window);

  window.fetch = async (input, init) => {
    if (!needsPass(input, init)) return send(input, init);
    await renewPass(false);
    let response: Response | null = null;
    let failure: unknown;
    try {
      response = await send(input, init);
    } catch (error) {
      failure = error;
    }
    const refused = response ? refusedAtTheDoor(response) || sentToLogin(response) : isRead(init);
    if (refused && !init?.signal?.aborted && (await renewPass(true))) return send(input, init);
    if (response) return response;
    throw failure;
  };
}
