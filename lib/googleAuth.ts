/**
 * Turns the OAuth refresh token into short-lived access tokens, cached and shared
 * by everything that talks to Gmail (sending and reading) in one request.
 */
export type GoogleAuthConfig = { clientId: string; clientSecret: string; refreshToken: string };
export type GoogleAuth = { accessToken(): Promise<string>; invalidate(): void };
export type AuthOptions = { fetch?: typeof fetch; now?: () => number };

const TOKEN_URL = "https://oauth2.googleapis.com/token";

/** Google's JSON error body → a short, secret-free sentence. */
export async function describeGoogleFailure(res: Response): Promise<string> {
  try {
    const j = (await res.json()) as { error?: string | { message?: string }; error_description?: string };
    if (typeof j.error === "string") return [j.error, j.error_description].filter(Boolean).join(": ");
    if (j.error?.message) return j.error.message;
  } catch {
    // not JSON
  }
  return res.statusText || "no details";
}

/**
 * Can we sign in to Google right now? "ok", or a short secret-free reason
 * (e.g. "revoked: invalid_grant ..."), so a broken token shows up on the status page, not on grading day.
 */
export async function checkSignIn(auth: GoogleAuth): Promise<string> {
  try {
    await auth.accessToken();
    return "ok";
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return /invalid_grant/.test(msg) ? `revoked: ${msg}` : `failed: ${msg}`;
  }
}

export function createGoogleAuth(cfg: GoogleAuthConfig, opts: AuthOptions = {}): GoogleAuth {
  const doFetch = opts.fetch ?? fetch;
  const now = opts.now ?? Date.now;
  let cached: { token: string; expiresAt: number } | null = null;
  let inflight: Promise<string> | null = null;

  return {
    async accessToken() {
      if (cached && now() < cached.expiresAt - 60_000) return cached.token;
      // Parallel callers share one token request.
      inflight ??= (async () => {
        const res = await doFetch(TOKEN_URL, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "refresh_token",
            client_id: cfg.clientId,
            client_secret: cfg.clientSecret,
            refresh_token: cfg.refreshToken,
          }).toString(),
        });
        if (!res.ok) throw new Error(`Google sign-in failed (${res.status}): ${await describeGoogleFailure(res)}`);
        const j = (await res.json()) as { access_token: string; expires_in?: number };
        cached = { token: j.access_token, expiresAt: now() + (j.expires_in ?? 3600) * 1000 };
        return j.access_token;
      })().finally(() => {
        inflight = null;
      });
      return inflight;
    },
    invalidate() {
      cached = null;
    },
  };
}
