import { asValue } from "@medusajs/framework/awilix";
import type { MedusaContainer } from "@medusajs/framework/types";
import { MedusaError } from "@medusajs/framework/utils";
import type {
  DocumentJobRequest,
  DocumentJob,
  DocumentRequester,
} from "./job-types";
export const DOCUMENT_REQUESTER = "manta_document_requester";
export type DocumentAuthorizationStage =
  "submit" | "execute" | "heartbeat" | "publish" | "retry";
export type DocumentAuthorizationTarget = Readonly<
  DocumentJobRequest & Partial<Pick<DocumentJob, "id" | "status">>
>;
export type DocumentJobAuthorizer = (
  job: DocumentAuthorizationTarget,
  container: MedusaContainer,
  stage: DocumentAuthorizationStage,
) => Promise<void> | void;
export class DocumentJobAuthorizationError extends MedusaError {
  readonly error_code = "AUTHORIZATION_DENIED";
  constructor() {
    super(
      MedusaError.Types.FORBIDDEN,
      "Document authorization no longer permits this job",
    );
  }
}
function requester(value: unknown): DocumentRequester {
  const candidate = value as DocumentRequester | undefined;
  if (
    !candidate ||
    !["user", "customer", "api-key", "system"].includes(candidate.actor_type) ||
    typeof candidate.actor_id !== "string" ||
    !candidate.actor_id ||
    candidate.actor_id.length > 200
  )
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Invalid document requester",
    );
  return { actor_type: candidate.actor_type, actor_id: candidate.actor_id };
}
/** Caller must pass native authenticated context or a trusted server identity. */
export function setDocumentRequester(
  container: MedusaContainer,
  identity: unknown,
): void {
  container.register({ [DOCUMENT_REQUESTER]: asValue(requester(identity)) });
}
export function getDocumentRequester(
  container: MedusaContainer,
): DocumentRequester | undefined {
  const has = (container as any).hasRegistration;
  if (typeof has === "function" && !has.call(container, DOCUMENT_REQUESTER))
    return undefined;
  let value: unknown;
  try {
    value = container.resolve(DOCUMENT_REQUESTER);
  } catch (error) {
    if (typeof has === "function") throw error;
    return undefined;
  }
  // Lightweight test containers may return a generic module for unknown registrations.
  if (
    !value ||
    typeof value !== "object" ||
    (!("actor_id" in value) && !("actor_type" in value))
  )
    return undefined;
  return requester(value);
}
/** Policies live on the Documents module instance, not in a process-global registry. */
export async function assertDocumentJobAuthorized(
  container: MedusaContainer,
  job: DocumentAuthorizationTarget,
  stage: DocumentAuthorizationStage,
): Promise<void> {
  const service = container.resolve<any>("manta_documents");
  for (const authorize of service.jobAuthorizers?.values() ?? []) {
    try {
      await authorize(
        Object.freeze({
          ...job,
          requested_by: job.requested_by
            ? Object.freeze({ ...job.requested_by })
            : undefined,
        }),
        container,
        stage,
      );
    } catch {
      throw new DocumentJobAuthorizationError();
    }
  }
}
