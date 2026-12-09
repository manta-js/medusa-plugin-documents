import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { extname, join } from "node:path";

const root = new URL("../", import.meta.url);
const output = new URL(".medusa/server/ui/", root);
const require = createRequire(new URL("package.json", root));
await rm(output, { recursive: true, force: true });
execFileSync(process.execPath, [require.resolve("typescript/bin/tsc"), "-p", fileURLToPath(new URL("tsconfig.ui.json", root))], { stdio: "inherit", cwd: fileURLToPath(root) });

// TypeScript's Bundler mode preserves extensionless source imports. Explicit JS
// specifiers keep the public ESM graph importable by Node as well as native Vite.
async function qualifyImports(folder: string) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) await qualifyImports(path);
    else if (entry.name.endsWith(".js") || entry.name.endsWith(".d.ts")) {
      const source = await readFile(path, "utf8");
      const qualified = source.replace(/(\bfrom\s*["']|\bimport\s*\(\s*["']|\bimport\s*["'])(\.{1,2}\/[^"']+)(["'])/g, (match: string, start: string, specifier: string, end: string) => extname(specifier) || specifier.includes("?") ? match : `${start}${specifier}.js${end}`);
      await writeFile(path, qualified);
    }
  }
}
await qualifyImports(fileURLToPath(output));
for (const name of ["index.js", "index.d.ts"]) {
  const source = await readFile(new URL(`ui/${name}`, output), "utf8");
  await writeFile(new URL(name, output), source.replaceAll('"../admin/', '"./admin/'));
}
await rm(new URL("ui/", output), { recursive: true, force: true });
await mkdir(output, { recursive: true });
await cp(new URL("src/ui/styles.css", root), new URL("styles.css", output));
await writeFile(new URL("package.json", output), JSON.stringify({ type: "module" }) + "\n");
// Upstream native UI exposes separate CommonJS and browser ESM builds. Keeping
// both conditions allows server-side consumers to inspect/render the closed UI
// without loading browser-only preview assets or relying on a custom loader.
execFileSync(process.execPath, [require.resolve("typescript/bin/tsc"), "-p", fileURLToPath(new URL("tsconfig.ui-cjs.json", root))], { stdio: "inherit", cwd: fileURLToPath(root) });
const commonjs = new URL("cjs/", output);
for (const name of ["index.js", "index.d.ts"]) {
  const entry = await readFile(new URL(`ui/${name}`, commonjs), "utf8");
  await writeFile(new URL(name, commonjs), entry.replaceAll('"../admin/', '"./admin/'));
}
await rm(new URL("ui/", commonjs), { recursive: true, force: true });
await writeFile(new URL("package.json", commonjs), JSON.stringify({ type: "commonjs" }) + "\n");
console.log("Built generic Documents UI JavaScript, declarations and stylesheet");
