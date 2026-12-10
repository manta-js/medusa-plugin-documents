import { createStep, createWorkflow, StepResponse, WorkflowResponse } from "@medusajs/framework/workflows-sdk";
import { executeNativeDocumentStep, finalizeNativeDocumentStep, type NativeDocumentInput, type NativeDocumentOutcome } from "../lib/native-execution";
import { NATIVE_DOCUMENT_EXECUTION, NATIVE_DOCUMENT_RENDER_STEP, NATIVE_DOCUMENT_FINALIZE_STEP } from "../lib/execution-identity";

const execute = createStep(
  { name: NATIVE_DOCUMENT_RENDER_STEP, async: true, retryIntervalAwaiting: 5, maxRetries: 3, retryInterval: 2 },
  async (input: NativeDocumentInput, { container }) => {
    const outcome = await executeNativeDocumentStep(container, input);
    return outcome ? new StepResponse(outcome) : undefined;
  },
);
const finalize = createStep(
  { name: NATIVE_DOCUMENT_FINALIZE_STEP, maxRetries: 3, retryInterval: 2 },
  async (input: NativeDocumentOutcome, { container }) => {
    await finalizeNativeDocumentStep(container, input);
    if (input.status === "failed" || input.status === "cancelled")
      return StepResponse.permanentFailure(`Document ${input.job_id} ${input.status}`);
    return new StepResponse(input);
  },
);
export const nativeDocumentExecutionWorkflow = createWorkflow(
  { name: NATIVE_DOCUMENT_EXECUTION, store: true, retentionTime: 7 * 86400 },
  (input: NativeDocumentInput) => new WorkflowResponse(finalize(execute(input))),
);
