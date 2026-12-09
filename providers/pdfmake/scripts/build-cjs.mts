import { readFile, writeFile } from "node:fs/promises";
// Node >=22.22 supports require() of this synchronous ESM graph.
await writeFile(new URL("../dist/index.cjs", import.meta.url), 'module.exports = require("./index.js");\n');
await writeFile(new URL("../dist/index.d.cts", import.meta.url), await readFile(new URL("../dist/index.d.ts", import.meta.url), "utf8"));
