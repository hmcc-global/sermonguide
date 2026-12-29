import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";

// Old addresses keep working: each guide lists the ones it used to have under
// `aliases:`. A guide's own address always wins over somebody's alias. Also lets
// people leave off ".html".
function guideRedirects() {
  const dir = path.join(process.cwd(), "..", "content");
  const files = fs.readdirSync(dir).filter((f) => /^[^_.].*\.ya?ml$/.test(f));
  const slugs = new Set(files.map((f) => f.replace(/\.ya?ml$/, "")));
  const out = [];
  const add = (from, to) => out.push({ source: from, destination: `/${to}.html`, permanent: false });
  for (const file of files) {
    const slug = file.replace(/\.ya?ml$/, "");
    add(`/${slug}`, slug);
    let aliases = [];
    try {
      const guide = yaml.load(fs.readFileSync(path.join(dir, file), "utf-8"), { schema: yaml.JSON_SCHEMA });
      if (Array.isArray(guide?.aliases)) aliases = guide.aliases.map(String);
    } catch {
      /* the page build reports malformed files */
    }
    for (const alias of aliases) {
      if (slugs.has(alias) || !/^[a-z0-9-]+$/.test(alias)) continue;
      add(`/${alias}.html`, slug);
      add(`/${alias}`, slug);
      out.push({ source: `/download/${alias}.:type(pdf|docx)`, destination: `/download/${slug}.:type`, permanent: false });
    }
  }
  return out;
}

/** @type {import('next').NextConfig} */
export default {
  reactStrictMode: true,
  // The app reads ../content at build time, so the repo root is the project root.
  outputFileTracingRoot: path.join(process.cwd(), ".."),
  turbopack: { root: path.join(process.cwd(), "..") },
  redirects: async () => guideRedirects(),
};
