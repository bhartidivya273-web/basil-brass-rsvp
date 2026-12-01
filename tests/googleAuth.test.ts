import { describe, it, expect } from "vitest";
import { checkSignIn, createGoogleAuth } from "@/lib/googleAuth";

const cfg = { clientId: "cid", clientSecret: "secret-value", refreshToken: "refresh-value" };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const withReply = (r: Response) => (async () => r) as unknown as typeof fetch;

describe("checkSignIn", () => {
  it("says ok when Google issues an access token", async () => {
    const auth = createGoogleAuth(cfg, { fetch: withReply(json({ access_token: "at", expires_in: 3600 })) });
    expect(await checkSignIn(auth)).toBe("ok");
  });

  it("says revoked, with Google's reason and no secrets, when the refresh token is dead", async () => {
    const auth = createGoogleAuth(cfg, {
      fetch: withReply(json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, 400)),
    });
    const r = await checkSignIn(auth);
    expect(r).toBe("revoked: Google sign-in failed (400): invalid_grant: Token has been expired or revoked.");
    expect(r).not.toMatch(/secret-value|refresh-value/);
  });

  it("says failed for other problems", async () => {
    const auth = createGoogleAuth(cfg, { fetch: withReply(json({ error: "invalid_client" }, 401)) });
    expect(await checkSignIn(auth)).toMatch(/^failed: .*invalid_client/);
  });
});
