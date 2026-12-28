import { NextRequest, type NextResponse } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createFake, envFor, googleEnv, PEOPLE, sampleVtt } from "./fake-services.mjs";
import { GET as start } from "@/app/api/auth/google/route";
import { GET as callback } from "@/app/api/auth/callback/route";
import { GET as me } from "@/app/api/auth/me/route";
import { POST as signOut } from "@/app/api/auth/signout/route";
import { GET as guides } from "@/app/api/admin/guides/route";
import { POST as remove } from "@/app/api/admin/delete/route";
import { GET as inbox, POST as deliver } from "@/app/api/inbox/route";
import { POST as upload } from "@/app/api/upload/route";
import { roleOf, safeNext, seal } from "@/lib/session";

// The whole trip: our redirect, a pretend Google that signs real tokens, and back.
const HERE = "http://localhost:3000";
const fake = createFake();
let google: Record<string, string>;

beforeAll(async () => {
  const port = await fake.listen();
  google = googleEnv(port);
  Object.assign(process.env, envFor(port));
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterAll(() => fake.close());
beforeEach(() => {
  Object.assign(process.env, google);
  fake.state.claims = {};
  fake.seed("guides", { "content/risen-part-1.yaml": "series: Risen\ndate: '2026-04-05'\nrecap:\n  - He is risen.\n" });
  fake.seed("private", {});
});
afterEach(() => {
  for (const k of Object.keys(google)) delete process.env[k];
});

type Init = { method?: string; headers?: Record<string, string>; body?: string };
const req = (path: string, cookie = "", init: Init = {}) =>
  new NextRequest(new URL(path, HERE), { ...init, headers: { host: "localhost:3000", cookie, ...init.headers } });
const cookiesOf = (res: NextResponse) =>
  res.cookies.getAll().filter((c) => c.value).map((c) => `${c.name}=${c.value}`).join("; ");

async function begin(next = "/create") {
  const res = await start(req(`/api/auth/google?next=${encodeURIComponent(next)}`));
  const page = await (await fetch(res.headers.get("location")!)).text();
  const back = (who: string) => {
    const i = PEOPLE.findIndex((p) => p.email === who);
    return [...page.matchAll(/href="([^"]+)"/g)][i][1];
  };
  return { res, cookie: cookiesOf(res), back };
}
async function signIn(who: string, next?: string) {
  const trip = await begin(next);
  const res = await callback(req(trip.back(who), trip.cookie));
  return { to: res.headers.get("location")!.replace(HERE, ""), cookie: cookiesOf(res), res };
}

describe("who gets in", () => {
  it("lets people on the list in, and brings them back to where they were", async () => {
    const { to, cookie, res } = await signIn("leader@hmcc.net", "/create?inbox=2026-12-27-x");
    expect(to).toBe("/create?inbox=2026-12-27-x");
    expect(res.cookies.get("studio_session")).toMatchObject({ httpOnly: true, sameSite: "lax" });
    expect((await (await me(req("/api/auth/me", cookie))).json()).person).toEqual({
      email: "leader@hmcc.net",
      name: "Lee Der",
      admin: false,
    });
    expect((await inbox(req("/api/inbox", cookie))).status).toBe(200);
    expect((await guides(req("/api/admin/guides", cookie))).status).toBe(401);
  });

  it("lets admins do both", async () => {
    const { cookie } = await signIn("admin@hmcc.net", "/manage");
    expect((await inbox(req("/api/inbox", cookie))).status).toBe(200);
    expect((await guides(req("/api/admin/guides", cookie))).status).toBe(200);
  });

  it.each(["member@hmcc.net", "leader@gmail.com", "leader@elsewhere.org"])("refuses %s", async (who) => {
    const { to, cookie } = await signIn(who);
    expect(to).toBe("/create?signin=refused");
    expect(cookie).toBe("");
  });

  it("refuses a personal account that uses a listed address, and an unconfirmed one", async () => {
    fake.state.claims = { hd: undefined };
    expect((await signIn("leader@hmcc.net")).to).toBe("/create?signin=refused");
    fake.state.claims = { email_verified: false };
    expect((await signIn("leader@hmcc.net")).to).toBe("/create?signin=refused");
  });

  it("refuses a token that was made for another app, has expired, or isn't from Google", async () => {
    for (const claims of [{ aud: "other-app" }, { exp: 1000, iat: 900 }, { iss: "https://evil.example" }]) {
      fake.state.claims = claims;
      const { to, cookie } = await signIn("leader@hmcc.net");
      expect(to).toBe("/create?signin=failed");
      expect(cookie).toBe("");
    }
  });

  it("needs the browser that started, and works once", async () => {
    const trip = await begin();
    const other = await begin();
    const back = trip.back("leader@hmcc.net");
    expect((await callback(req(back))).headers.get("location")).toContain("signin=failed");
    expect((await callback(req(back, other.cookie))).headers.get("location")).toContain("signin=failed");
    expect(cookiesOf(await callback(req(back, trip.cookie)))).toContain("studio_session=");
    expect((await callback(req(back, trip.cookie))).headers.get("location")).toContain("signin=failed");
  });
});

describe("staying in", () => {
  it("takes effect at once when someone is taken off the list", async () => {
    const { cookie } = await signIn("leader@hmcc.net");
    process.env.STUDIO_LEADERS = "";
    expect((await inbox(req("/api/inbox", cookie))).status).toBe(401);
  });

  it("refuses made-up, altered and expired cookies", async () => {
    const who = { email: "admin@hmcc.net", name: "x" };
    const good = seal("session", { ...who, exp: Date.now() + 60_000 });
    const [, mac] = good.split(".");
    const forged = `${Buffer.from(JSON.stringify({ ...who, exp: 9e15 })).toString("base64url")}.${mac}`;
    const tryIt = async (v: string) => (await inbox(req("/api/inbox", `studio_session=${v}`))).status;
    expect(await tryIt(good)).toBe(200);
    expect(await tryIt(forged)).toBe(401);
    expect(await tryIt(`${good}x`)).toBe(401);
    expect(await tryIt(seal("session", { ...who, exp: Date.now() - 1 }))).toBe(401);
    expect(await tryIt(seal("signin", { ...who, exp: Date.now() + 60_000 }))).toBe(401);
    process.env.GOOGLE_CLIENT_SECRET = "replaced";
    expect(await tryIt(good)).toBe(401);
  });

  it("only accepts changes made from our own pages", async () => {
    const { cookie } = await signIn("admin@hmcc.net");
    const del = (headers: Record<string, string>) =>
      remove(req("/api/admin/delete", cookie, { method: "POST", headers, body: JSON.stringify({ slug: "risen-part-1" }) }));
    expect((await del({})).status).toBe(401);
    expect((await del({ origin: "https://evil.example" })).status).toBe(401);
    expect(Object.keys(fake.files("guides"))).toHaveLength(1);
    expect((await del({ origin: HERE })).status).toBe(200);
  });

  it("signs out", async () => {
    const res = await signOut(req("/api/auth/signout", "", { method: "POST" }));
    expect(res.cookies.get("studio_session")).toMatchObject({ value: "", maxAge: 0 });
  });
});

describe("passcodes", () => {
  const passcodes = { "x-app-passcode": "demo-leader", "x-admin-passcode": "demo-admin" };

  it("open nothing, uploads included, once Google is set up", async () => {
    expect((await inbox(req("/api/inbox", "", { headers: passcodes }))).status).toBe(401);
    expect((await guides(req("/api/admin/guides", "", { headers: passcodes }))).status).toBe(401);
    const body = JSON.stringify({
      type: "blob.generate-client-token",
      payload: { pathname: "a.mp3", callbackUrl: HERE, clientPayload: "demo-leader", multipart: false },
    });
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_store_fake";
    const send = async (cookie: string) =>
      (await upload(req("/api/upload", cookie, { method: "POST", headers: { origin: HERE }, body }))).status;
    expect(await send("")).toBe(401);
    expect(await send((await signIn("leader@hmcc.net")).cookie)).toBe(200);
    delete process.env.BLOB_READ_WRITE_TOKEN;
  });

  it("don't come back if Google is only half set up", async () => {
    delete process.env.GOOGLE_CLIENT_SECRET;
    process.env.STUDIO_LEADERS = process.env.STUDIO_ADMINS = "";
    expect((await inbox(req("/api/inbox", "", { headers: passcodes }))).status).toBe(401);
    expect(await (await me(req("/api/auth/me"))).json()).toEqual({
      mode: "google",
      person: null,
      missing: ["GOOGLE_CLIENT_SECRET", "STUDIO_ADMINS"],
    });
  });

  it("still work until it is", async () => {
    delete process.env.GOOGLE_CLIENT_ID;
    expect((await inbox(req("/api/inbox", "", { headers: passcodes }))).status).toBe(200);
    expect(await (await me(req("/api/auth/me"))).json()).toEqual({ mode: "passcode" });
  });

  it("SermonClipper can still deliver, with its own key or the old passcode", async () => {
    const body = JSON.stringify({ vtt: sampleVtt(), title: "Sunday", date: "2026-12-27", words: 10 });
    for (const key of ["demo-inbox", "demo-leader"]) {
      const headers = { "x-app-passcode": key };
      expect((await deliver(req("/api/inbox", "", { method: "POST", headers, body }))).status).toBe(200);
    }
    expect((await deliver(req("/api/inbox", "", { method: "POST", body }))).status).toBe(401);
  });
});

describe("small print", () => {
  it("reads the list however it was typed, and only trusts hmcc.net", () => {
    process.env.STUDIO_LEADERS = "One@HMCC.net;two@hmcc.net\nthree@hmcc.net, four@nothmcc.net x@hmcc.net.evil.com";
    expect(["one@hmcc.net", "TWO@hmcc.net", "three@hmcc.net"].map(roleOf)).toEqual(["leader", "leader", "leader"]);
    expect(["four@nothmcc.net", "x@hmcc.net.evil.com", "", "hmcc.net"].map(roleOf)).toEqual([null, null, null, null]);
  });

  it("only ever returns to the studio", () => {
    expect(safeNext("/manage?edit=risen-part-1")).toBe("/manage?edit=risen-part-1");
    for (const bad of ["https://evil.example", "//evil.example", "/create/../x", "/create\\@evil", "", null]) {
      expect(safeNext(bad)).toBe("/create");
    }
  });
});
