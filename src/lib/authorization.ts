import { MedusaError } from "@medusajs/framework/utils";
/** Auth context must come from native authenticate middleware, never from a request body. */
export function requireMerchantActor(
  context: { actor_id?: unknown; actor_type?: unknown } | undefined,
): string {
  if (
    !context ||
    typeof context.actor_id !== "string" ||
    !context.actor_id ||
    !["user", "api-key"].includes(String(context.actor_type))
  )
    throw new MedusaError(
      MedusaError.Types.UNAUTHORIZED,
      "Merchant authentication required",
    );
  return context.actor_id;
}
