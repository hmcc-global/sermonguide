import { createHash, timingSafeEqual } from "crypto";
import type { NextRequest } from "next/server";
import { roleOf, sessionFrom, usesGoogle, type Person } from "@/lib/session";

// Who may do what. Every API route calls one of these before doing any work.
//
// With Google sign-in set up, people get in by being on the list and passcodes open
// nothing. Without it, the two shared passcodes are used.

// Constant-time secret comparison. Hashing both sides to a fixed 32-byte digest
// means timingSafeEqual always gets equal-length buffers and the secret's length
// isn't leaked. Fails closed when `expected` is unset or `given` is missing/empty.
export function secretsMatch(given: string | null | undefined, expected: string | undefined): boolean {
  if (!expected || typeof given !== "string" || given.length === 0) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

// The browser sends the sign-in cookie by itself, so a change must also come from one
// of our own pages and not from another site.
function fromOurPages(req: NextRequest): boolean {
  if (req.method === "GET" || req.method === "HEAD") return true;
  try {
    return new URL(req.headers.get("origin") ?? "").host === (req.headers.get("host") ?? req.nextUrl.host);
  } catch {
    return false;
  }
}

// The list is read on every request, so somebody taken off it is out at once,
// whatever their cookie says.
export function signedInPerson(req: NextRequest): Person | null {
  const session = usesGoogle() ? sessionFrom(req) : null;
  const role = session && roleOf(session.email);
  return session && role ? { email: session.email, name: session.name, admin: role === "admin" } : null;
}

/** Draft and publish. Admins can too when signed in with Google. */
export function checkLeader(req: NextRequest, passcode = req.headers.get("x-app-passcode")): boolean {
  if (usesGoogle()) return fromOurPages(req) && signedInPerson(req) !== null;
  return secretsMatch(passcode, process.env.APP_PASSCODE);
}

/** Edit, rename and delete. */
export function checkAdmin(req: NextRequest): boolean {
  if (usesGoogle()) return fromOurPages(req) && signedInPerson(req)?.admin === true;
  return secretsMatch(req.headers.get("x-admin-passcode"), process.env.ADMIN_PASSCODE);
}

// Deliveries from SermonClipper, which is a program and can't sign in with Google.
// INBOX_TOKEN can only add transcripts, so a leaked key can't publish anything.
// APP_PASSCODE still works here until SermonClipper has its own key.
export function checkDeliveryKey(req: NextRequest): boolean {
  const given = req.headers.get("x-inbox-token") ?? req.headers.get("x-app-passcode");
  return secretsMatch(given, process.env.INBOX_TOKEN) || secretsMatch(given, process.env.APP_PASSCODE);
}
