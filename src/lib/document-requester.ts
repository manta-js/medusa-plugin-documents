import type { AuthenticatedMedusaRequest } from "@medusajs/framework/http";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { requireMerchantActor } from "./authorization";
import { documentRequesterSchema } from "./job-schema";
import type { DocumentRequester } from "./job-types";

/** Validate explicit trusted server origins; never pass client input here. */
export function normalizeDocumentRequester(value: unknown): DocumentRequester {
  const parsed = documentRequesterSchema.safeParse(value === undefined ? { type: "system" } : value);
  if (!parsed.success) throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid document requester");
  return parsed.data;
}

/** Carry native authenticated provenance into a custom Admin route or its workflow. */
export async function documentRequester(req: AuthenticatedMedusaRequest): Promise<DocumentRequester> {
  const id = requireMerchantActor(req.auth_context);
  if (req.auth_context.actor_type === "api-key") return { type: "system" };
  const users = req.scope.resolve<{ retrieveUser?: (id: string) => Promise<{ first_name?: string | null; last_name?: string | null }> }>(Modules.USER);
  let user: { first_name?: string | null; last_name?: string | null } | undefined;
  try { user = await users.retrieveUser?.(id); }
  catch (error) {
    if (!(error instanceof MedusaError) || error.type !== MedusaError.Types.NOT_FOUND) throw error;
  }
  const name = [user?.first_name, user?.last_name].filter(part => typeof part === "string" && part.trim()).map(part => part!.trim()).join(" ").slice(0, 500) || null;
  return { type: "user", id, name };
}
