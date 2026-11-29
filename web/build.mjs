// Builds Tyst's user interface into one self-contained HTML file for the Android app.
//
//   web/src/template.html  the page layout and styles
//   web/src/app.js         the user interface code
//   web/src/core.js        encryption helpers around the age-encryption library
//
// Output: app/src/main/assets/index.html (committed, and rebuilt in CI to check it matches).
// Fonts are embedded, because the app has no internet access.
import { build } from "esbuild";
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "app", "src", "main", "assets", "index.html");

const result = await build({
  entryPoints: [join(here, "src", "app.js")],
  bundle: true,
  format: "iife",
  minify: true,
  target: "es2022",
  legalComments: "none",
  metafile: true,
  write: false,
});
const js = result.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");

// The encryption worker, bundled on its own and embedded as text; the page starts it from a blob: URL.
const worker = await build({ entryPoints: [join(here, "src", "worker.js")], bundle: true, format: "iife", minify: true, target: "es2022", legalComments: "none", write: false });
const workerScript = "window.TYST_WORKER=" + JSON.stringify(worker.outputFiles[0].text).replace(/</g, "\\u003c") + ";";

// Licenses of every package that ends up in the bundle, plus the embedded fonts, for the in-app licenses screen.
const bundled = new Set();
for (const input of Object.keys(result.metafile.inputs)) {
  const m = input.match(/node_modules\/((?:@[^/]+\/)?[^/]+)\//);
  if (m) bundled.add(m[1]);
}
const licenseOf = pkg => {
  const dir = join(here, "node_modules", ...pkg.split("/"));
  const meta = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const file = readdirSync(dir).find(f => /^(licen[cs]e|copying)(\.(md|txt))?$/i.test(f));
  if (!file) throw new Error(`No license file found for ${pkg}`);
  return { name: pkg, version: meta.version, license: meta.license, text: readFileSync(join(dir, file), "utf8").trim() };
};
const licenses = [...bundled].sort().map(licenseOf);
licenses.push(
  { ...licenseOf("@fontsource/jetbrains-mono"), name: "JetBrains Mono (font)" },
  { ...licenseOf("@fontsource/vt323"), name: "VT323 (font)" },
);
const licenseScript = "window.TYST_LICENSES=" + JSON.stringify(licenses).replace(/</g, "\\u003c") + ";";

const font = (pkg, file, family, weight) => {
  const data = readFileSync(join(here, "node_modules", "@fontsource", pkg, "files", file)).toString("base64");
  return `@font-face{font-family:"${family}";font-style:normal;font-weight:${weight};font-display:swap;src:url(data:font/woff2;base64,${data}) format("woff2")}`;
};
const fonts = [
  font("vt323", "vt323-latin-400-normal.woff2", "VT323", 400),
  ...[400, 500, 600, 700].map(w => font("jetbrains-mono", `jetbrains-mono-latin-${w}-normal.woff2`, "JetBrains Mono", w)),
].join("\n");

const template = readFileSync(join(here, "src", "template.html"), "utf8");
for (const ph of ["/*FONTS*/", "/*LICENSES*/", "/*BUNDLE*/"]) if (!template.includes(ph)) throw new Error(`template.html is missing ${ph}`);
const html = template.replace("/*FONTS*/", () => fonts).replace("/*LICENSES*/", () => licenseScript + workerScript).replace("/*BUNDLE*/", () => js);

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log(`Wrote ${out} (${(html.length / 1024).toFixed(0)} KB)`);
