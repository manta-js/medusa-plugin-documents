import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, rmdir, rm, realpath, lstat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep, dirname, basename, isAbsolute } from "node:path";
import { Transform, type Readable, type Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  MedusaError,
  Modules,
  ContainerRegistrationKeys,
} from "@medusajs/framework/utils";
import { StepResponse } from "@medusajs/framework/workflows-sdk";
import type {
  MedusaContainer,
  IFileModuleService,
  IWorkflowEngineService,
} from "@medusajs/framework/types";
import type DocumentsModuleService from "../modules/documents/service";
import { validateDocumentJobRequest, validateJobJson } from "../lib/job-schema";
import type { DocumentJob, DocumentJobRequest } from "../lib/job-types";
import {
  assertDocumentJobAuthorized,
  getDocumentRequester,
  DocumentJobAuthorizationError,
} from "../lib/job-authorization";
export const DOCUMENT_JOB_WORKFLOW = "manta-document-job";
export const DOCUMENT_JOB_STEP = "manta-document-job-await-worker";
export const DOCUMENT_JOB_EVENT = "manta.documents.job.requested";
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener("abort", onAbort, { once: true });
    promise
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", onAbort));
  });
}
function bounded<T>(
  promise: Promise<T>,
  milliseconds: number,
  message: string,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () =>
        reject(new MedusaError(MedusaError.Types.UNEXPECTED_STATE, message)),
      milliseconds,
    );
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}
const cleanupMs = (service: DocumentsModuleService) =>
  service.cleanupTimeoutMs ?? 5000;
async function removeUpload(
  container: MedusaContainer,
  id: string,
  attempt: string,
  key: string,
) {
  const service = serviceOf(container);
  const state = await bounded(
    service.documentUploadCleanupState(id, attempt, key),
    cleanupMs(service),
    "Document upload ownership check timed out",
  );
  if (state === "active") return;
  if (state === "referenced") {
    await bounded(
      service.forgetDocumentUpload(id, attempt, key),
      cleanupMs(service),
      "Canonical document upload ledger cleanup timed out",
    );
    return;
  }
  await bounded(
    container.resolve<IFileModuleService>(Modules.FILE).deleteFiles(key),
    cleanupMs(service),
    "Document File deletion timed out",
  );
  await bounded(
    service.clearDocumentUpload(id, key),
    cleanupMs(service),
    "Document upload cleanup persistence timed out",
  );
  await bounded(
    service.forgetDocumentUpload(id, attempt, key),
    cleanupMs(service),
    "Document upload ledger cleanup timed out",
  );
}
const validWorkspaceIdentity = (value: string) =>
  /^[a-zA-Z0-9_-]{1,200}$/.test(value);
async function assertTemporaryAncestors(directory: string) {
  const uid = process.getuid?.();
  let current = directory;
  while (true) {
    const stat = await lstat(current);
    const parent = dirname(current);
    // A container filesystem root can have an unmapped owner (65534). It is
    // the host trust anchor, rather than an application-selected ancestor.
    const trustedOwner =
      parent === current ||
      uid === undefined ||
      stat.uid === uid ||
      stat.uid === 0;
    const writableByOthers = (stat.mode & 0o022) !== 0;
    if (
      !stat.isDirectory() ||
      stat.isSymbolicLink() ||
      !trustedOwner ||
      (writableByOthers && (stat.mode & 0o1000) === 0)
    )
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Refusing untrusted writable document temporary ancestor",
      );
    if (parent === current) break;
    current = parent;
  }
}
async function assertPrivateWorkspaceDirectory(directory: string) {
  const stat = await lstat(directory);
  if (
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    (await realpath(directory)) !== directory
  )
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Refusing symbolic document workspace directory",
    );
  if (
    (process.getuid && stat.uid !== process.getuid()) ||
    (stat.mode & 0o077) !== 0
  )
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Refusing non-private document workspace permissions",
    );
}
async function prepareWorkspace(id: string, attempt: string) {
  if (![id, attempt].every(validWorkspaceIdentity))
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Invalid document attempt workspace identity",
    );
  const temporaryRoot = await realpath(tmpdir());
  await assertTemporaryAncestors(temporaryRoot);
  const root = join(temporaryRoot, "manta-document-jobs");
  await mkdir(root, { recursive: true, mode: 0o700 });
  await assertPrivateWorkspaceDirectory(root);
  const parent = join(root, id);
  await mkdir(parent, { mode: 0o700 }).catch((error) => {
    if (error.code !== "EEXIST") throw error;
  });
  await assertPrivateWorkspaceDirectory(parent);
  return join(parent, attempt);
}
async function cleanWorkspace(path: string, id: string) {
  const attempt = basename(path);
  const parent = dirname(path);
  const root = dirname(parent);
  if (
    !isAbsolute(path) ||
    ![id, attempt].every(validWorkspaceIdentity) ||
    basename(root) !== "manta-document-jobs" ||
    path !== join(root, id, attempt)
  )
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Refusing to clean a foreign document workspace",
    );
  // Prior workers may use another TMPDIR. Only remove the engine's own private,
  // canonical attempt path under a trusted ancestor chain; never follow symlinks.
  try {
    await assertTemporaryAncestors(dirname(root));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  for (const directory of [root, parent, path]) {
    try {
      await assertPrivateWorkspaceDirectory(directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
  }
  await rm(path, { recursive: true, force: true });
  await rmdir(parent).catch(() => undefined);
}
const serviceOf = (container: MedusaContainer) =>
  container.resolve<DocumentsModuleService>("manta_documents");
const canonical = (v: any): string =>
  v === null || typeof v !== "object"
    ? JSON.stringify(v)
    : Array.isArray(v)
      ? `[${v.map(canonical).join(",")}]`
      : `{${Object.keys(v)
          .filter((k) => v[k] !== undefined)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
          .join(",")}}`;

async function dispatch(
  container: MedusaContainer,
  job: Pick<DocumentJob, "id">,
) {
  const pending = await serviceOf(container).prepareDocumentJobDispatch(job.id);
  if (!pending) return;
  const transactionId = pending.workflow_transaction_id;
  // Durable engine executes only a short async waiting step. The worker is an event subscriber.
  await container
    .resolve<IWorkflowEngineService>(Modules.WORKFLOW_ENGINE)
    .run(DOCUMENT_JOB_WORKFLOW, { input: { job_id: job.id }, transactionId });
}
async function requestQueuedWork(
  container: MedusaContainer,
  job: Pick<DocumentJob, "id">,
) {
  const service = serviceOf(container);
  try {
    await bounded(
      dispatch(container, job),
      service.dispatchTimeoutMs ?? 250,
      "Document queued workflow dispatch timed out",
    );
  } catch (error) {
    container
      .resolve<any>(ContainerRegistrationKeys.LOGGER)
      .warn(
        `Document ${job.id} workflow awaiting reconciliation: ${String(error)}`,
      );
  }
  // Existing waiting executions may not emit again. Delivery is independent
  // from redispatch; the database lease is the authority for claiming work.
  await bounded(
    container.resolve<any>(Modules.EVENT_BUS).emit({
      name: DOCUMENT_JOB_EVENT,
      data: { job_id: job.id },
    }),
    service.dispatchTimeoutMs ?? 250,
    "Document queued worker delivery timed out",
  );
}
async function wakeQueuedWork(container: MedusaContainer) {
  const service = serviceOf(container);
  const queued = await bounded(
    service.listQueuedDocumentJobsForDispatch(),
    cleanupMs(service),
    "Document queued work lookup timed out",
  );
  for (const job of queued) await requestQueuedWork(container, job);
}
export async function submitDocumentJob(
  container: MedusaContainer,
  raw: DocumentJobRequest,
): Promise<DocumentJob> {
  const initiatingActor = getDocumentRequester(container);
  const request = validateDocumentJobRequest({
    ...raw,
    ...(initiatingActor ? { requested_by: initiatingActor } : {}),
  });
  const service = serviceOf(container);
  await assertDocumentJobAuthorized(container, request, "submit");
  const provider = service.jobProviders.get(request.provider_id);
  if (!provider || !provider.formats.includes(request.format))
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Document provider or format is not configured",
    );
  if (request.access !== "public" && !service.privateStorageVerified)
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Private File storage must be verified in Documents module options",
    );
  const fingerprint = createHash("sha256")
    .update(canonical({ ...request, requested_by: undefined }))
    .digest("hex");
  const job = (await service.admitDocumentJob({
    ...request,
    fingerprint,
  })) as unknown as DocumentJob;
  if (job.status === "queued") {
    try {
      await bounded(
        dispatch(container, job),
        service.dispatchTimeoutMs ?? 250,
        "Document dispatch timed out",
      );
    } catch (error) {
      // The committed row is the outbox: reconciliation retries dispatch after a broker outage.
      container
        .resolve<any>(ContainerRegistrationKeys.LOGGER)
        .warn(
          `Document ${job.id} awaiting dispatch: ${error instanceof Error ? error.message : String(error)}`,
        );
    }
  }
  return job;
}

async function acknowledge(container: MedusaContainer, job: DocumentJob) {
  if (!job.workflow_transaction_id) return;
  const engine = container.resolve<IWorkflowEngineService>(
    Modules.WORKFLOW_ENGINE,
  );
  const response = {
    idempotencyKey: {
      workflowId: DOCUMENT_JOB_WORKFLOW,
      transactionId: job.workflow_transaction_id,
      stepId: DOCUMENT_JOB_STEP,
      action: "invoke" as const,
    },
    stepResponse: new StepResponse({ job_id: job.id, status: job.status }),
  };
  try {
    await engine.setStepSuccess(response);
  } catch (error) {
    // Cancellation may commit in the admission/dispatch crash gap, before the execution exists.
    // Starting the same transaction is idempotent; a terminal job cannot be claimed by the emitted worker.
    try {
      await engine.run(DOCUMENT_JOB_WORKFLOW, {
        input: { job_id: job.id },
        transactionId: job.workflow_transaction_id,
      });
      await engine.setStepSuccess(response);
    } catch {
      throw error;
    }
  }
  await serviceOf(container).acknowledgeDocumentJob(
    job.id,
    job.workflow_transaction_id,
  );
}

export async function processDocumentJob(
  container: MedusaContainer,
  id: string,
): Promise<DocumentJob | null> {
  const service = serviceOf(container);
  const job = (await bounded(
    service.claimDocumentJob(id, randomUUID()),
    cleanupMs(service),
    "Document claim timed out",
  )) as (DocumentJob & { workspace_path?: string }) | null;
  if (!job) return null;
  const attempt = job.attempt_id!;
  const controller = new AbortController();
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let timedOut = false;
  let beating: Promise<unknown> | undefined;
  let workspace: string | undefined;
  let uploadedKey: string | undefined;
  let committed = false;
  let originalError: unknown;
  let sourceStream: Readable | undefined;
  let uploadStream: Writable | undefined;
  let uploadSettled: Promise<unknown> | undefined;
  const files = container.resolve<IFileModuleService>(Modules.FILE);
  const fence = (data: Record<string, unknown>) =>
    abortable(service.fenceDocumentJob(id, attempt, data), controller.signal);
  const deadline = setTimeout(() => {
    timedOut = originalError === undefined;
    const error = new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Document generation exceeded configured maximum duration",
    );
    originalError ??= error;
    controller.abort(error);
  }, service.maxDurationMs);
  const beat = async () => {
    await assertDocumentJobAuthorized(container, job, "heartbeat");
    await fence({
      heartbeat_at: new Date(),
      lease_expires_at: new Date(Date.now() + service.leaseMs),
    });
  };
  heartbeat = setInterval(
    () => {
      if (beating || controller.signal.aborted) return;
      beating = bounded(
        beat(),
        Math.max(1000, Math.floor(service.leaseMs / 3)),
        "Document lease heartbeat timed out",
      )
        .catch((error) => {
          originalError ??= error;
          controller.abort(error);
        })
        .finally(() => {
          beating = undefined;
        });
    },
    Math.min(1000, Math.floor(service.leaseMs / 3)),
  );
  heartbeat.unref();
  try {
    const orphan = (job as DocumentJob & { upload_file_id?: string })
      .upload_file_id;
    if (orphan) {
      await abortable(
        removeUpload(container, id, attempt, orphan),
        controller.signal,
      );
    }
    await abortable(
      assertDocumentJobAuthorized(container, job, "execute"),
      controller.signal,
    );
    const provider = service.jobProviders.get(job.provider_id);
    if (!provider)
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Document provider no longer configured",
      );
    await abortable(
      Promise.resolve(provider.validate?.(job.input)),
      controller.signal,
    );
    if (job.workspace_path) {
      await cleanWorkspace(job.workspace_path, id);
      await abortable(
        service.clearDocumentWorkspace(id, job.workspace_path),
        controller.signal,
      );
    }
    workspace = await prepareWorkspace(id, attempt);
    await fence({ workspace_path: workspace });
    await mkdir(workspace, { mode: 0o700 });
    const generation = provider.generate({
      input: job.input,
      format: job.format,
      outputPath: join(workspace, `artifact.${job.format}`),
      workspacePath: workspace,
      signal: controller.signal,
      job_id: id,
      attempt_id: attempt,
      container,
      checkpoint: job.checkpoint,
      reportProgress: async (progress) => {
        if (
          !Number.isFinite(progress.completed) ||
          progress.completed < 0 ||
          (progress.total !== undefined &&
            (!Number.isFinite(progress.total) ||
              progress.total < progress.completed)) ||
          (progress.phase?.length ?? 0) > 200
        )
          throw new MedusaError(
            MedusaError.Types.INVALID_DATA,
            "Invalid document progress",
          );
        await fence({
          progress: {
            completed: progress.completed,
            ...(progress.total !== undefined ? { total: progress.total } : {}),
            ...(progress.phase !== undefined ? { phase: progress.phase } : {}),
          },
        });
      },
      saveCheckpoint: async (checkpoint) => {
        validateJobJson(checkpoint);
        if (Buffer.byteLength(JSON.stringify(checkpoint)) > 1024 * 1024)
          throw new MedusaError(
            MedusaError.Types.INVALID_DATA,
            "Document checkpoint exceeds 1 MiB",
          );
        await fence({ checkpoint });
      },
    });
    // An ignored abort cannot hold the persisted attempt open forever. Trusted CPU code still
    // requires a separate process to stop computation; the engine can only fence late results.
    generation
      .then(
        async (artifact) => {
          if (controller.signal.aborted) {
            artifact.stream?.destroy();
            if (workspace) await cleanWorkspace(workspace, id);
          }
        },
        () => undefined,
      )
      .catch((error) =>
        container
          .resolve<any>(ContainerRegistrationKeys.LOGGER)
          .error(`Late document attempt ${attempt} cleanup failed`, error),
      );
    const artifact = await abortable(generation, controller.signal);
    sourceStream = artifact.stream;
    controller.signal.throwIfAborted();
    if (artifact.mime_type !== provider.mimeTypes[job.format])
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Unexpected document MIME type",
      );
    if (artifact.path) {
      const resolved = await realpath(artifact.path);
      if (!resolved.startsWith(workspace + sep))
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          "Document artifact must belong to its attempt workspace",
        );
    }
    await abortable(
      assertDocumentJobAuthorized(container, job, "publish"),
      controller.signal,
    );
    await fence({ status: "uploading" });
    const allocation = files.getUploadStream({
      filename: `${id}-${attempt}.${job.format}`,
      mimeType: artifact.mime_type,
      access: job.access,
    });
    allocation
      .then(
        async (late) => {
          if (!controller.signal.aborted) return;
          late.promise.catch(() => undefined);
          late.writeStream.destroy(
            controller.signal.reason instanceof Error
              ? controller.signal.reason
              : undefined,
          );
          // Allocation may resolve after this job timed out or was retried. Its own ledger row
          // survives a changed job attempt and never overwrites the current upload reference.
          await bounded(
            service.recordDocumentUpload(id, attempt, late.fileKey),
            cleanupMs(service),
            "Late upload ledger persistence timed out",
          );
          await removeUpload(container, id, attempt, late.fileKey);
        },
        () => undefined,
      )
      .catch((error) =>
        container
          .resolve<any>(ContainerRegistrationKeys.LOGGER)
          .error(
            `Late document upload for ${id}/${attempt} requires reconciliation`,
            error,
          ),
      );
    const upload = await abortable(allocation, controller.signal);
    uploadedKey = upload.fileKey;
    uploadStream = upload.writeStream;
    const uploadResult = upload.promise.then(
      (value) => ({ value }),
      (error) => ({ error }),
    );
    uploadSettled = uploadResult;
    // Persist the external key before writing: a killed process leaves an explicit cleanup candidate.
    // A provider can still crash between allocating its key and returning it; external exactly-once is not promised.
    await abortable(
      service.recordDocumentUpload(id, attempt, uploadedKey),
      controller.signal,
    );
    await fence({ upload_file_id: uploadedKey });
    // Attach rejection handling before starting the pipeline; both promises must settle before cleanup.
    let bytes = 0;
    const hash = createHash("sha256");
    const meter = new Transform({
      transform(chunk, _encoding, callback) {
        bytes += chunk.length;
        if (bytes > service.maxBytes)
          return callback(
            new MedusaError(
              MedusaError.Types.INVALID_DATA,
              "Document artifact exceeds configured byte limit",
            ),
          );
        hash.update(chunk);
        callback(null, chunk);
      },
    });
    try {
      await pipeline(
        artifact.path ? createReadStream(artifact.path) : artifact.stream!,
        meter,
        upload.writeStream,
        { signal: controller.signal },
      );
    } catch (error) {
      upload.writeStream.destroy(
        error instanceof Error
          ? error
          : new MedusaError(MedusaError.Types.INVALID_DATA, String(error)),
      );
      originalError ??= error;
      await abortable(uploadResult, controller.signal).catch(() => undefined);
      throw error;
    }
    const result = await abortable(uploadResult, controller.signal);
    if ("error" in result) throw result.error;
    controller.signal.throwIfAborted();
    await abortable(
      assertDocumentJobAuthorized(container, job, "publish"),
      controller.signal,
    );
    const ready = (await fence({
      status: "ready",
      file_id: upload.fileKey,
      mime_type: artifact.mime_type,
      upload_file_id: null,
      byte_size: bytes,
      checksum: hash.digest("hex"),
      lease_expires_at: null,
    })) as unknown as DocumentJob;
    committed = true;
    void bounded(
      acknowledge(container, ready),
      cleanupMs(service),
      "Document workflow acknowledgement timed out",
    ).catch(() => undefined); // Reconciler owns the durable completion gap.
    return ready;
  } catch (error) {
    originalError ??= error;
    const current = (await bounded(
      service.retrieveDocumentJob(id),
      cleanupMs(service),
      "Document failure state lookup timed out",
    ).catch(() => null)) as unknown as DocumentJob | null;
    if (current?.status === "ready" && current.file_id === uploadedKey) {
      // The transaction committed but its response was lost. The persisted
      // canonical File must survive; never use a local boolean as its authority.
      committed = true;
      void bounded(
        acknowledge(container, current),
        cleanupMs(service),
        "Recovered document acknowledgement timed out",
      ).catch(() => undefined);
      return current;
    }
    if (
      current?.attempt_id === attempt &&
      ["running", "uploading"].includes(current.status)
    ) {
      try {
        await bounded(
          service.fenceDocumentJob(id, attempt, {
            status: current.cancel_requested ? "cancelled" : "failed",
            error_code: current.cancel_requested
              ? "CANCELLED"
              : originalError instanceof DocumentJobAuthorizationError
                ? "AUTHORIZATION_DENIED"
                : timedOut
                  ? "GENERATION_TIMEOUT"
                  : "GENERATION_FAILED",
            lease_expires_at: null,
          }),
          cleanupMs(service),
          "Document failure persistence timed out",
        );
      } catch {
        /* Lease lost: reconciliation owns this row. Preserve the original provider/upload error. */
      }
    }
    throw originalError;
  } finally {
    clearTimeout(deadline);
    if (heartbeat) clearInterval(heartbeat);
    if (!committed) {
      sourceStream?.destroy();
      uploadStream?.destroy(
        originalError instanceof Error ? originalError : undefined,
      );
      if (uploadSettled && !controller.signal.aborted)
        await bounded(
          uploadSettled,
          cleanupMs(service),
          "Document upload abandonment timed out",
        ).catch(() => undefined);
    }
    if (beating)
      await bounded(
        beating,
        cleanupMs(service),
        "Document heartbeat completion timed out",
      ).catch(() => undefined);
    if (uploadedKey && !committed) {
      try {
        await removeUpload(container, id, attempt, uploadedKey);
      } catch (error) {
        container
          .resolve<any>(ContainerRegistrationKeys.LOGGER)
          .error(
            `Orphan document upload ${uploadedKey} requires reconciliation`,
            error,
          );
      }
    }
    if (workspace) {
      try {
        await cleanWorkspace(workspace, id);
        await bounded(
          service.clearDocumentWorkspace(id, workspace),
          cleanupMs(service),
          "Document workspace cleanup persistence timed out",
        );
      } catch (error) {
        container
          .resolve<any>(ContainerRegistrationKeys.LOGGER)
          .error(`Document workspace ${workspace} requires cleanup`, error);
      }
    }
    try {
      await wakeQueuedWork(container);
    } catch (error) {
      container
        .resolve<any>(ContainerRegistrationKeys.LOGGER)
        .warn(`Document queued work awaiting reconciliation: ${String(error)}`);
    }
  }
}

export async function cancelDocumentJob(
  container: MedusaContainer,
  id: string,
) {
  return serviceOf(container).controlDocumentJob(id, "cancel");
}
export async function retryDocumentJob(container: MedusaContainer, id: string) {
  const existing = (await serviceOf(container).retrieveDocumentJob(
    id,
  )) as unknown as DocumentJob;
  await assertDocumentJobAuthorized(container, existing, "retry");
  const job = (await serviceOf(container).controlDocumentJob(
    id,
    "retry",
  )) as unknown as DocumentJob;
  try {
    await bounded(
      dispatch(container, job),
      serviceOf(container).dispatchTimeoutMs ?? 250,
      "Document retry dispatch timed out",
    );
  } catch (error) {
    container
      .resolve<any>(ContainerRegistrationKeys.LOGGER)
      .warn(`Document retry ${id} awaiting dispatch: ${String(error)}`);
  }
  return job;
}
export async function reconcileDocumentJobs(container: MedusaContainer) {
  const service = serviceOf(container);
  const orphans = await bounded(
    service.listOrphanDocumentUploads(),
    cleanupMs(service),
    "Document orphan lookup timed out",
  );
  for (const orphan of orphans) {
    try {
      // A failed lookup is unknown state, never proof of an absent owner.
      await removeUpload(
        container,
        orphan.job_id,
        orphan.attempt_id,
        orphan.file_id,
      );
    } catch (error) {
      container
        .resolve<any>(ContainerRegistrationKeys.LOGGER)
        .error(`Document orphan ${orphan.id} requires reconciliation`, error);
    }
  }
  const jobs = (await bounded(
    service.listDocumentJobsForReconciliation(),
    cleanupMs(service),
    "Document reconciliation lookup timed out",
  )) as (DocumentJob & { upload_file_id?: string; workspace_path?: string })[];
  for (const job of jobs) {
    try {
      if (
        ["ready", "failed", "cancelled"].includes(job.status) &&
        job.workspace_path
      ) {
        await cleanWorkspace(job.workspace_path, job.id);
        await bounded(
          service.clearDocumentWorkspace(job.id, job.workspace_path),
          cleanupMs(service),
          "Document workspace reconciliation persistence timed out",
        );
      }
      if (
        ["ready", "failed", "cancelled"].includes(job.status) &&
        job.upload_file_id
      ) {
        await removeUpload(
          container,
          job.id,
          job.attempt_id!,
          job.upload_file_id,
        );
      }
      if (job.status === "queued") {
        await requestQueuedWork(container, job);
      } else if (
        ["running", "uploading"].includes(job.status) &&
        new Date(job.lease_expires_at ?? 0).getTime() < Date.now()
      ) {
        if (job.cancel_requested)
          await bounded(
            service.expireCancelledDocumentJob(job.id),
            cleanupMs(service),
            "Document cancellation reconciliation timed out",
          );
        else
          await bounded(
            container
              .resolve<any>(Modules.EVENT_BUS)
              .emit({ name: DOCUMENT_JOB_EVENT, data: { job_id: job.id } }),
            service.dispatchTimeoutMs ?? 250,
            "Document reconciliation event dispatch timed out",
          );
      } else if (["ready", "failed", "cancelled"].includes(job.status))
        await bounded(
          acknowledge(container, job),
          cleanupMs(service),
          "Document terminal workflow acknowledgement timed out",
        );
    } catch (error) {
      container
        .resolve<any>(ContainerRegistrationKeys.LOGGER)
        .error(`Document reconciliation failed for ${job.id}`, error);
    }
  }
}
