export * from "./await-job";
export * from "./async";
export * from "./native-execution";
import { MedusaError } from "@medusajs/framework/utils";
import {
  createWorkflow,
  createStep,
  StepResponse,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { Modules } from "@medusajs/framework/utils";
import type {
  IFileModuleService,
  ILockingModule,
} from "@medusajs/framework/types";
import { DOCUMENTS_MODULE } from "../modules/documents";
import type DocumentsModuleService from "../modules/documents/service";
import { generateDocument } from "../lib/generate";
import type {
  GeneratedDocument,
  DocumentTemplate,
  GenerateDocumentInput,
} from "../lib/types";
export const mantaGenerateDocumentFileStep = createStep(
  "manta-generate-document-file",
  async (input: GenerateDocumentInput, { container }) => {
    const service = container.resolve<DocumentsModuleService>(DOCUMENTS_MODULE);
    const fileService = container.resolve<IFileModuleService>(Modules.FILE);
    const locking = container.resolve<ILockingModule>(Modules.LOCKING);
    const result = await locking.execute(
      `manta_documents:${input.owner_scope}:${input.idempotency_key}`,
      async (signal) => {
        const [template] = await service.listDocumentTemplates({
          handle: input.template_handle,
          version: input.template_version,
          published: true,
        });
        if (!template)
          throw new MedusaError(
            MedusaError.Types.NOT_FOUND,
            "Published document template not found",
          );
        if (input.access !== "public" && !service.privateStorageVerified)
          throw new MedusaError(
            MedusaError.Types.INVALID_DATA,
            "Private File storage must be verified in Documents module options",
          );
        const renderer = service.documentProviders.get(template.provider_id);
        if (!renderer)
          throw new MedusaError(
            MedusaError.Types.INVALID_DATA,
            "Legacy synchronous document generation is not configured. Use submitDocumentJobStep and awaitDocumentJobStep with an asynchronous provider.",
          );
        return generateDocument(
          {
            template: template as unknown as DocumentTemplate,
            signal,
            renderer,
            files: fileService,
            store: {
              find: async (owner_scope, idempotency_key) => {
                const [row] = await service.listGeneratedDocuments({
                  owner_scope,
                  idempotency_key,
                });
                return row as unknown as GeneratedDocument | undefined;
              },
              create: async (data) =>
                (await service.createGeneratedDocuments(
                  data as never,
                )) as unknown as GeneratedDocument,
              update: async (data, expectedAttemptId) =>
                (await service.updateGenerationAttempt(
                  data,
                  expectedAttemptId!,
                )) as unknown as GeneratedDocument,
            },
          },
          input,
        );
      },
    );
    return new StepResponse(result);
  },
);
/** Privileged workflow: invoking integration authorizes owner_scope/source and supplies frozen data. */
const mantaGenerateDocumentWorkflow = createWorkflow(
  "manta-generate-document",
  (input: GenerateDocumentInput) =>
    new WorkflowResponse(mantaGenerateDocumentFileStep(input)),
);

export const generateDocumentStep = mantaGenerateDocumentFileStep;

export const generateDocumentWorkflow = mantaGenerateDocumentWorkflow;
