import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk";
import {
  registerDocumentJobWaiter,
  type DocumentJobResult,
} from "../lib/continuations";
import { submitDocumentJob } from "../async";
import type { DocumentJobRequest } from "../lib/job-types";

/** Await an existing job in any persisted server workflow. Owner authorization belongs to the caller. */
export const awaitDocumentJobStep = createStep(
  { name: "manta-await-document-job", async: true },
  async (
    input: { job_id: string },
    context,
  ): Promise<StepResponse<DocumentJobResult> | undefined> =>
    registerDocumentJobWaiter(context.container, input, context),
);
/** Admit a job from a server-authorized owner scope, then compose awaitDocumentJobStep with its id. */
export const submitDocumentJobStep = createStep(
  "manta-submit-document-job",
  async (input: { request: DocumentJobRequest }, { container }) =>
    new StepResponse(await submitDocumentJob(container, input.request)),
);
export type { DocumentJobResult } from "../lib/continuations";
