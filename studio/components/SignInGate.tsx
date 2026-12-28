"use client";

import { useEffect, useState, type ReactNode } from "react";
import { api, ApiError, messageOf, type Access, type Person } from "@/lib/client";
import { StudioNav, type Screen } from "./StudioNav";

// Decides what to show. The real check is on every API route.

type Me = { mode: "passcode" } | { mode: "google"; person: Person | null; missing: string[] };

const PASSCODE = {
  create: { header: "x-app-passcode", storageKey: "studio_passcode", authPath: "/api/auth" },
  manage: { header: "x-admin-passcode", storageKey: "studio_admin_passcode", authPath: "/api/admin/auth" },
} as const;

const PROBLEMS: Record<string, string> = {
  refused:
    "That Google account can't use the studio. Choose your @hmcc.net account. If you did, ask whoever looks after the studio to add you.",
  failed: "Signing in didn't work. Try again.",
  cancelled: "You left Google before signing in.",
};

export function SignInGate({
  title,
  screen,
  children,
}: {
  title: string;
  screen: Screen;
  children: (access: Access) => ReactNode;
}) {
  const [me, setMe] = useState<Me | null>(null);
  const [access, setAccess] = useState<Access | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [offline, setOffline] = useState<string | null>(null);

  async function load() {
    setOffline(null);
    try {
      const found = await api<Me>("/api/auth/me", {});
      if (found.mode === "google") {
        forgetPasscodes();
        if (found.person && (screen === "create" || found.person.admin)) setAccess({ person: found.person });
      }
      setMe(found);
    } catch (e) {
      setOffline(messageOf(e));
    }
  }

  useEffect(() => {
    const url = new URL(window.location.href);
    const code = url.searchParams.get("signin");
    if (code) {
      setProblem(PROBLEMS[code] ?? PROBLEMS.failed);
      url.searchParams.delete("signin");
      window.history.replaceState(null, "", url.pathname + url.search);
    }
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Don't offer a leader a page that will turn them away.
  const canManage = me !== null && !(me.mode === "google" && me.person && !me.person.admin);
  const nav = <StudioNav current={screen} canManage={canManage} />;

  if (access) {
    return (
      <>
        {nav}
        {children(access)}
        {access.person && <SignedInAs person={access.person} />}
      </>
    );
  }

  return (
    <>
      {nav}
      <main className="wrap narrow">
        <h1>{title}</h1>
        {offline ? (
          <div className="card">
            <p className="error" role="alert">
              {offline}
            </p>
            <button type="button" onClick={() => void load()}>
              Try again
            </button>
          </div>
        ) : !me ? (
          <p className="card working" role="status">
            <span className="spinner" aria-hidden="true" />
            One moment…
          </p>
        ) : me.mode === "passcode" ? (
          <PasscodeForm screen={screen} onOpen={setAccess} />
        ) : (
          <GoogleCard screen={screen} person={me.person} missing={me.missing} problem={problem} />
        )}
      </main>
    </>
  );
}

function GoogleCard({
  screen,
  person,
  missing,
  problem,
}: {
  screen: Screen;
  person: Person | null;
  missing: string[];
  problem: string | null;
}) {
  if (missing.length) {
    return (
      <div className="card">
        <p className="error" role="alert">
          Google sign-in isn&apos;t finished. Add {missing.join(" and ")} in Vercel, then redeploy.
        </p>
      </div>
    );
  }
  // Come back to the same sermon the email linked to.
  const signIn = () =>
    window.location.assign(
      `/api/auth/google?next=${encodeURIComponent(window.location.pathname + window.location.search)}`,
    );
  return (
    <div className="card">
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
      {person ? (
        <p>
          You&apos;re signed in as <strong>{person.email}</strong>. This account can write guides but can&apos;t edit or
          delete published ones.
        </p>
      ) : (
        <p>Use your @hmcc.net account.</p>
      )}
      <div className="actions">
        <button type="button" onClick={signIn}>
          {person ? "Use another account" : "Sign in with Google"}
        </button>
        {person && screen === "manage" && <a href="/create">Write a guide</a>}
      </div>
    </div>
  );
}

function SignedInAs({ person }: { person: Person }) {
  const [error, setError] = useState<string | null>(null);
  async function signOut() {
    try {
      await api("/api/auth/signout", { person }, { method: "POST" });
      window.location.reload();
    } catch (e) {
      setError(messageOf(e));
    }
  }
  return (
    <footer className="wrap account">
      <span>Signed in as {person.email}</span>
      <button type="button" className="link" onClick={() => void signOut()}>
        Sign out
      </button>
      {error && (
        <span className="error" role="alert">
          {error}
        </span>
      )}
    </footer>
  );
}

function forgetPasscodes() {
  try {
    for (const p of Object.values(PASSCODE)) localStorage.removeItem(p.storageKey);
  } catch {
    /* storage blocked, so nothing was kept */
  }
}

// Used until Google sign-in is set up. Asks once per device.
function PasscodeForm({ screen, onOpen }: { screen: Screen; onOpen: (a: Access) => void }) {
  const { header, storageKey, authPath } = PASSCODE[screen];
  const [passcode, setPasscode] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function unlock(value: string, saved: boolean) {
    setBusy(true);
    setError(null);
    const access: Access = { header, passcode: value };
    try {
      await api(authPath, access);
      try {
        localStorage.setItem(storageKey, value);
      } catch {
        /* they'll be asked again next time */
      }
      onOpen(access);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setError(saved ? "The passcode has changed. Enter the new one." : "That passcode isn't right.");
      } else setError(messageOf(e));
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

  return (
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
  );
}
