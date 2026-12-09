import type {
  MedusaRequest,
  MedusaResponse,
  MedusaNextFunction,
} from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
const privilegedDocumentWorkflows = new Set([
  "manta-document-job",
  "manta-document-job-await-worker",
  "manta-generate-document",
  "manta-generate-document-file",
]);
/** Generic HTTP execution must never supply trusted generation scope/data. Backend workflow.run remains available. */
export function guardDocumentWorkflowMutation(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
): void {
  let path: string;
  try {
    path = req.originalUrl
      .split("?")[0]
      .split("/")
      .map((segment) => decodeURIComponent(segment))
      .join("/")
      .replace(/\/+$/, "");
  } catch {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Invalid URL encoding",
    );
  }
  const workflowId = path.split("/")[3]?.toLowerCase();
  if (workflowId && privilegedDocumentWorkflows.has(workflowId))
    throw new MedusaError(
      MedusaError.Types.FORBIDDEN,
      "Use the dedicated Documents API for document generation",
    );
  next();
}
