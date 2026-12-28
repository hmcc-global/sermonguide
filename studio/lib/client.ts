// Browser helpers for the create and manage screens.

export type Person = { email: string; name: string; admin: boolean };
// A Google sign-in travels in a cookie the page can't see, so only a passcode is sent here.
export type Access = {
  person?: Person;
  header?: "x-app-passcode" | "x-admin-passcode";
  passcode?: string;
};

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly data: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/** Call one of the app's own routes. Every failure becomes a sentence a person can act on. */
export async function api<T>(
  path: string,
  access: Access,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: {
        ...(access.header && access.passcode ? { [access.header]: access.passcode } : {}),
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
    });
  } catch {
    throw new ApiError("Can't connect. Check your internet and try again.", 0);
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const message =
      res.status === 401
        ? access.person
          ? "You're signed out. Sign in again in a new tab, then come back here and try again."
          : "The passcode has changed. Reload the page and enter the new one."
        : typeof data.error === "string"
          ? data.error
          : res.status === 504
            ? "That took too long and was stopped. Try again."
            : "Something went wrong. Try again.";
    throw new ApiError(message, res.status, data);
  }
  return data as T;
}

export const messageOf = (e: unknown): string =>
  e instanceof Error && e.message ? e.message : "Something went wrong. Try again.";

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// localStorage can be full or blocked (private browsing); the screens work without it.
export function readStored<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
export function store(key: string, value: unknown): boolean {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function timeAgo(iso?: string): string {
  const then = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(then)) return "";
  const m = Math.floor(Math.max(0, Date.now() - then) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.floor(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}
