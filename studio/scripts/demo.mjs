// npm run demo: the whole studio on this computer with made-up services. Nothing is
// published anywhere. Passcodes: demo-leader for /create, demo-admin for /manage.
import { spawn } from "node:child_process";
import path from "node:path";
import { createFake, envFor, realGuides, sampleVtt } from "../test/fake-services.mjs";

const PORT = process.env.PORT || "3000";
const fake = createFake({ publishDelay: 12_000 });
const vtt = sampleVtt();
const inbox = (id, title, date, extra = {}) => ({
  [`inbox/${id}.vtt`]: vtt,
  [`inbox/${id}.json`]: JSON.stringify({ title, date, words: 5200, receivedAt: new Date(Date.now() - 5_400_000).toISOString(), ...extra }),
});
fake.seed("guides", realGuides(path.join(process.cwd(), "..", "content")));
fake.seed("private", {
  ...inbox("2027-01-03-storm", "Sunday service, January 3", "2027-01-03"),
  ...inbox("2027-01-06-prayer", "Wednesday prayer night", "2027-01-06"),
});
const env = envFor(await fake.listen());
console.log(`\nDemo studio: http://localhost:${PORT}/create (passcode ${env.APP_PASSCODE})`);
console.log(`Manage:      http://localhost:${PORT}/manage (passcode ${env.ADMIN_PASSCODE})\n`);
const next = spawn("npx", ["next", process.argv[2] === "start" ? "start" : "dev", "-p", PORT], {
  stdio: "inherit",
  env: { ...process.env, ...env },
});
next.on("exit", (code) => process.exit(code ?? 0));
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => next.kill(s));
