import { MedusaError } from "@medusajs/framework/utils";
import type { AsyncDocumentProvider } from "./job-types";

export function createAsyncProviderRegistry(
  providers: readonly AsyncDocumentProvider[] = [],
): ReadonlyMap<string, AsyncDocumentProvider> {
  const registry = new Map<string, AsyncDocumentProvider>();
  for (const provider of providers) {
    if (
      !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,199}$/.test(provider.id) ||
      registry.has(provider.id) ||
      !provider.formats.length ||
      typeof provider.generate !== "function"
    )
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Invalid or duplicate document generation provider",
      );
    for (const format of provider.formats)
      if (
        !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(format) ||
        !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(provider.mimeTypes[format] ?? "")
      )
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          "Document provider must declare each format MIME type",
        );
    registry.set(provider.id, provider);
  }
  return registry;
}
