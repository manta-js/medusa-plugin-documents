import type {
  MedusaRequest,
  MedusaResponse,
  MedusaNextFunction,
} from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { DOCUMENTS_MODULE } from "../modules/documents";
import { NATIVE_DOCUMENT_EXECUTION, NATIVE_DOCUMENT_RENDER_STEP, NATIVE_DOCUMENT_FINALIZE_STEP } from "./execution-identity";

const privilegedDocumentSteps = new Set(["manta-await-document-job", "manta-submit-document-job", NATIVE_DOCUMENT_RENDER_STEP, NATIVE_DOCUMENT_FINALIZE_STEP]);
const privilegedDocumentWorkflows = new Set([NATIVE_DOCUMENT_EXECUTION, NATIVE_DOCUMENT_RENDER_STEP, NATIVE_DOCUMENT_FINALIZE_STEP]);
/** Generic HTTP execution must never supply trusted generation scope/data. Backend workflow.run remains available. */
export async function guardDocumentWorkflowMutation(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
): Promise<void> {
  let path: string;
  let workflowName: string | undefined;
  try {
    const segments = req.originalUrl
      .split("?")[0]
      .split("/")
      .map((segment) => decodeURIComponent(segment));
    workflowName = segments[3];
    path = segments.join("/").replace(/\/+$/, "");
  } catch {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Invalid URL encoding",
    );
  }
  const workflowId = workflowName?.toLowerCase();
  if (workflowId && privilegedDocumentWorkflows.has(workflowId))
    throw new MedusaError(
      MedusaError.Types.FORBIDDEN,
      "Use the dedicated Documents API for document generation",
    );
  // Native Medusa joins these fields, then reads the first four colon-delimited
  // parts. Match that effective identity, including embedded colons.
  if (/\/steps\/(?:success|failure)$/i.test(path)) {
    for (const body of [req.body, req.validatedBody]) {
      if (!body || typeof body !== "object") continue;
      const completion = body as Record<string, unknown>;
      if (typeof completion.transaction_id !== "string" || typeof completion.step_id !== "string") continue;
      const [effectiveWorkflow, transactionId, stepId, action] = [
        workflowName, completion.transaction_id, completion.step_id, completion.action === undefined ? "invoke" : String(completion.action).toLowerCase(),
      ].join(":").split(":");
      if (privilegedDocumentWorkflows.has(effectiveWorkflow.toLowerCase()) || privilegedDocumentSteps.has(stepId))
        throw new MedusaError(MedusaError.Types.FORBIDDEN, "Use the dedicated Documents API for document generation");
      // .config({ name }) may rename an await. Its persisted native identity
      // protects aliases without treating unrelated business steps as Documents.
      if (req.scope) {
        const service = req.scope.resolve<{ hasDocumentContinuation(key: string): Promise<boolean> }>(DOCUMENTS_MODULE);
        if (await service.hasDocumentContinuation([effectiveWorkflow, transactionId, stepId, action].join(":")))
          throw new MedusaError(MedusaError.Types.FORBIDDEN, "Use the dedicated Documents API for document generation");
      }
    }
  }
  next();
}
