import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import type { NextRequest, NextResponse } from "next/server";
import { CodeChallengeMethod, OAuth2Client } from "google-auth-library";

// Google sign-in for the people named in STUDIO_LEADERS and STUDIO_ADMINS.

const DOMAIN = "hmcc.net";
const SIGNED_IN_DAYS = 14;
const SIGN_IN_MINUTES = 10;

export type Person = { email: string; name: string; admin: boolean };
type Session = { email: string; name: string; exp: number };
type Attempt = { state: string; verifier: string; next: string; exp: number };

// Setting the client ID is what switches the studio from passcodes to Google. If the
// rest is missing, nobody gets in: it must never fall back to a passcode by accident.
export const usesGoogle = (): boolean => Boolean(process.env.GOOGLE_CLIENT_ID?.trim());

export function missingSettings(): string[] {
  const missing = process.env.GOOGLE_CLIENT_SECRET?.trim() ? [] : ["GOOGLE_CLIENT_SECRET"];
  if (!emails(process.env.STUDIO_ADMINS).length && !emails(process.env.STUDIO_LEADERS).length) {
    missing.push("STUDIO_ADMINS");
  }
  return missing;
}

const emails = (list: string | undefined): string[] =>
  (list ?? "")
    .toLowerCase()
    .split(/[\s,;]+/)
    .filter((e) => e.endsWith(`@${DOMAIN}`));

export function roleOf(email: string): "admin" | "leader" | null {
  const e = email.trim().toLowerCase();
  if (emails(process.env.STUDIO_ADMINS).includes(e)) return "admin";
  return emails(process.env.STUDIO_LEADERS).includes(e) ? "leader" : null;
}

// ---- Signed cookies. The key comes from the client secret, so replacing that secret
// ---- signs everyone out.

function sign(purpose: string, payload: string): string {
  const secret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!secret) throw new Error("GOOGLE_CLIENT_SECRET is not set");
  return createHmac("sha256", `studio:${secret}`).update(`${purpose}.${payload}`).digest("base64url");
}

export function seal(purpose: string, value: object): string {
  const payload = Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${payload}.${sign(purpose, payload)}`;
}

export function unseal<T extends { exp: number }>(purpose: string, sealed: string | undefined): T | null {
  const [payload, mac, extra] = (sealed ?? "").split(".");
  if (!payload || !mac || extra !== undefined) return null;
  try {
    const want = Buffer.from(sign(purpose, payload));
    const got = Buffer.from(mac);
    if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
    const value = JSON.parse(Buffer.from(payload, "base64url").toString()) as T;
    return value.exp > Date.now() ? value : null;
  } catch {
    return null;
  }
}

const isHttps = (req: NextRequest) => req.nextUrl.protocol === "https:";
// Browsers only accept a __Host- cookie from this exact site over https.
const cookieName = (req: NextRequest, name: string) => `${isHttps(req) ? "__Host-" : ""}studio_${name}`;

function setCookie(req: NextRequest, res: NextResponse, name: string, value: string, seconds: number) {
  res.cookies.set(cookieName(req, name), value, {
    httpOnly: true,
    secure: isHttps(req),
    sameSite: "lax",
    path: "/",
    maxAge: seconds,
  });
}

export const sessionFrom = (req: NextRequest): Session | null =>
  unseal<Session>("session", req.cookies.get(cookieName(req, "session"))?.value);

export function startSession(req: NextRequest, res: NextResponse, who: { email: string; name: string }) {
  const seconds = SIGNED_IN_DAYS * 86_400;
  setCookie(req, res, "session", seal("session", { ...who, exp: Date.now() + seconds * 1000 }), seconds);
}
export const endSession = (req: NextRequest, res: NextResponse) => setCookie(req, res, "session", "", 0);

// ---- The trip to Google and back ----

function client(req: NextRequest): OAuth2Client {
  const base = process.env.GOOGLE_SIGNIN_BASE_URL; // the demo and the tests
  return new OAuth2Client({
    clientId: process.env.GOOGLE_CLIENT_ID?.trim(),
    clientSecret: process.env.GOOGLE_CLIENT_SECRET?.trim(),
    redirectUri: `${req.nextUrl.origin}/api/auth/callback`,
    ...(base && {
      endpoints: {
        oauth2AuthBaseUrl: `${base}/signin`,
        oauth2TokenUrl: `${base}/signin/token`,
        oauth2FederatedSignonPemCertsUrl: `${base}/signin/certs`,
      },
    }),
  });
}

// Only ever return to the studio's own two screens.
export const safeNext = (next: string | null | undefined): string =>
  next && /^\/(create|manage)(\?[\w=&%.-]*)?$/.test(next) ? next : "/create";

export async function googleAddress(req: NextRequest, next: string): Promise<{ url: string; attempt: Attempt }> {
  const google = client(req);
  const { codeVerifier, codeChallenge } = await google.generateCodeVerifierAsync();
  const attempt = {
    state: randomBytes(24).toString("base64url"),
    verifier: codeVerifier,
    next: safeNext(next),
    exp: Date.now() + SIGN_IN_MINUTES * 60_000,
  };
  const url = google.generateAuthUrl({
    scope: ["openid", "email", "profile"],
    state: attempt.state,
    code_challenge: codeChallenge,
    code_challenge_method: CodeChallengeMethod.S256,
    prompt: "select_account", // many people have a personal account open too
    hd: "*", // offer work accounts, not personal ones. Only a hint: see whoSignedIn
  });
  return { url, attempt };
}

export const rememberAttempt = (req: NextRequest, res: NextResponse, a: Attempt) =>
  setCookie(req, res, "signin", seal("signin", a), SIGN_IN_MINUTES * 60);
export const forgetAttempt = (req: NextRequest, res: NextResponse) => setCookie(req, res, "signin", "", 0);
export const attemptFrom = (req: NextRequest): Attempt | null =>
  unseal<Attempt>("signin", req.cookies.get(cookieName(req, "signin"))?.value);

/** The person Google vouches for, or null if they may not come in. Throws if Google can't be asked. */
export async function whoSignedIn(
  req: NextRequest,
  code: string,
  verifier: string,
): Promise<{ email: string; name: string } | null> {
  const google = client(req);
  const { tokens } = await google.getToken({ code, codeVerifier: verifier });
  if (!tokens.id_token) throw new Error("Google sent no ID token");
  const ticket = await google.verifyIdToken({ idToken: tokens.id_token, audience: process.env.GOOGLE_CLIENT_ID?.trim() });
  const p = ticket.getPayload();
  // Anyone can open a personal Google account under an address they once had. `hd` is
  // only there when an organization runs the account, so without it we can't be sure.
  if (!p?.email || p.email_verified !== true || !p.hd) return null;
  const email = p.email.toLowerCase();
  return roleOf(email) ? { email, name: p.name?.trim() || email.split("@")[0] } : null;
}
