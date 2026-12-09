import { MedusaError } from "@medusajs/framework/utils";
import type { DocumentGenerationProvider } from "./types";
export function createProviderRegistry(
  providers: readonly DocumentGenerationProvider[] = [],
): ReadonlyMap<string, DocumentGenerationProvider> {
  const registry = new Map<string, DocumentGenerationProvider>();
  for (const provider of providers) {
    if (!provider.id || registry.has(provider.id) || !provider.formats.length)
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Invalid or duplicate document provider",
      );
    registry.set(provider.id, provider);
  }
  return registry;
}
