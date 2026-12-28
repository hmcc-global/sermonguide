"use client";

import { useEffect, useState, type ReactNode } from "react";
import { api, ApiError, messageOf, type Access } from "@/lib/client";

// Asks for the passcode once per device. The real check is on every API route;
// this only decides what to show.
export function PasscodeGate({
  title,
  header,
  storageKey,
  authPath,
  children,
}: {
  title: string;
  header: Access["header"];
  storageKey: string;
  authPath: string;
  children: (access: Access) => ReactNode;
}) {
  const [passcode, setPasscode] = useState("");
  const [access, setAccess] = useState<Access | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function unlock(value: string, saved: boolean) {
    setBusy(true);
    setError(null);
    try {
      await api(authPath, { header, passcode: value });
      try {
        localStorage.setItem(storageKey, value);
      } catch {
        /* they'll be asked again next time */
      }
      setAccess({ header, passcode: value });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setError(saved ? "The passcode has changed. Enter the new one." : "That passcode isn't right.");
      } else setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let saved = "";
    try {
      saved = localStorage.getItem(storageKey) ?? "";
    } catch {
      /* storage blocked */
    }
    if (saved) {
      setPasscode(saved);
      void unlock(saved, true);
    } else setBusy(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (access) return <>{children(access)}</>;

  return (
    <main className="wrap narrow">
      <h1>{title}</h1>
      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault();
          if (passcode.trim()) void unlock(passcode.trim(), false);
          else setError("Enter the passcode.");
        }}
      >
        <label htmlFor="passcode">Passcode</label>
        <input
          id="passcode"
          type="password"
          autoComplete="current-password"
          value={passcode}
          onChange={(e) => setPasscode(e.target.value)}
        />
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <button type="submit" disabled={busy}>
            {busy ? "Checking…" : "Continue"}
          </button>
        </div>
      </form>
    </main>
  );
}
