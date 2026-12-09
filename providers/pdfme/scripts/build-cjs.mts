import { readFile, writeFile } from "node:fs/promises";
// Node >=22.22 can require a synchronous ESM graph. Exercise both entries in consumer proofs.
for (const entry of ["index", "jsx"]) {
  await writeFile(new URL(`../dist/${entry}.cjs`, import.meta.url), `module.exports = require("./${entry}.js");\n`);
  const declaration = await readFile(new URL(`../dist/${entry}.d.ts`, import.meta.url), "utf8");
  await writeFile(new URL(`../dist/${entry}.d.cts`, import.meta.url), declaration
    .replace(/from "(@pdfme\/[^\"]+)";/g, 'from "$1" with { "resolution-mode": "import" };')
    .replace('from "./index.js";', 'from "./index.cjs";'));
}
