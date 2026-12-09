import { readFile, readdir, stat } from "node:fs/promises";
import { resolve } from "node:path";

// A pack consumes the already qualified build. Never rebuild it silently here.
type ExportTarget = string | { [key: string]: ExportTarget };
interface PackageManifest { name: string; exports: Record<string, ExportTarget> }
const root = process.cwd();
const manifest = JSON.parse(await readFile(resolve(root, "package.json"), "utf8")) as PackageManifest;
async function required(path: string) {
  const file = resolve(root, path);
  if (!(await stat(file)).isFile() || (await stat(file)).size === 0) throw new Error(`Missing or empty package artifact: ${path}`);
}
async function checkExport(target: ExportTarget): Promise<void> {
  if (typeof target !== "string") {
    for (const value of Object.values(target)) await checkExport(value);
    return;
  }
  if (!target.includes("*")) return required(target);
  const prefix = target.slice(0, target.indexOf("*"));
  const suffix = target.slice(target.indexOf("*") + 1);
  const entries = await readdir(resolve(root, prefix), { withFileTypes: true });
  const candidates = entries.filter(entry => suffix.startsWith("/") ? entry.isDirectory() : entry.isFile() && entry.name.endsWith(suffix));
  if (!candidates.length) throw new Error(`No artifacts match export: ${target}`);
  for (const entry of candidates) await required(prefix + entry.name + (suffix.startsWith("/") ? suffix : ""));
}
for (const target of Object.values(manifest.exports)) await checkExport(target);
const modules = resolve(root, "src/modules");
for (const entry of await readdir(modules, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const migrations = resolve(modules, entry.name, "migrations");
  const names = await readdir(migrations).catch((error: unknown) => { if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return []; throw error; });
  for (const name of names.filter(name => /^\.snapshot.*\.json$/.test(name))) {
    const source = await readFile(resolve(migrations, name));
    const target = resolve(root, ".medusa/server/src/modules", entry.name, "migrations", name);
    await required(target);
    if (!source.equals(await readFile(target))) throw new Error(`Stale migration snapshot: ${name}`);
  }
}
console.log(`Checked ${manifest.name} exports, Admin bundles and migration snapshots`);
