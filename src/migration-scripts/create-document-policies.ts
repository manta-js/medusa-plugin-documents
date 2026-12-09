import type { ExecArgs, IRbacModuleService } from "@medusajs/framework/types";
import { buildPolicies, Modules } from "@medusajs/framework/utils";
import { createRbacPoliciesWorkflow } from "@medusajs/medusa/core-flows";
import "../types/rbac";
/** Register optional native policies idempotently. No roles or assignments are granted. */
export default async function createDocumentPolicies({
  container,
}: ExecArgs): Promise<void> {
  if (!container.hasRegistration(Modules.RBAC)) return;
  const rbac = container.resolve<IRbacModuleService>(Modules.RBAC);
  const policies = buildPolicies({
    resource: ["manta_document", "manta_document_template"],
  });
  const existing = await rbac.listRbacPolicies(
    { key: policies.map((policy) => policy.key) },
    { take: policies.length, select: ["key"] },
  );
  const keys = new Set(existing.map((policy) => policy.key));
  const missing = policies.filter((policy) => !keys.has(policy.key));
  if (missing.length)
    await createRbacPoliciesWorkflow(container).run({
      input: { policies: missing },
    });
}
