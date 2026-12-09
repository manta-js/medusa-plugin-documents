import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// A pack consumes the qualified build. Missing dual-mode artifacts must fail,
// rather than fall back to ESM declarations in a CommonJS Medusa host.
type ExportTarget = string | { [condition: string]: ExportTarget };
interface ProviderManifest {
  name: string;
  exports: Record<string, ExportTarget>;
}

const root = new URL("../", import.meta.url);
const manifest = JSON.parse(await readFile(new URL("package.json", root), "utf8")) as ProviderManifest;
async function check(target: ExportTarget): Promise<void> {
  if (typeof target !== "string") {
    for (const value of Object.values(target)) await check(value);
    return;
  }
  const path = resolve(fileURLToPath(root), target);
  const file = await stat(path).catch(() => undefined);
  if (!file?.isFile() || !file.size) throw new Error(`Missing package artifact: ${target}. Run the complete provider build before packing.`);
}
for (const target of Object.values(manifest.exports)) await check(target);
console.error(`Checked ${manifest.name} ESM, CJS and declaration artifacts`);
