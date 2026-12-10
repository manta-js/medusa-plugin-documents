import { normalizeDocumentRequester } from "../../lib/document-requester";
import type { DocumentRequester } from "../../lib/job-types";
import { TEMPLATE_PROVIDER_ID } from "../../lib/document-template";
import { DocumentTemplateRuntime } from "../../lib/template-runtime";
import { defineDocumentTags, type DocumentTagDefinition } from "../../lib/document-tags";
import { randomUUID } from "node:crypto";
import type { Context } from "@medusajs/framework/types";
import {
  MedusaService,
  InjectManager,
  InjectTransactionManager,
  MedusaContext,
  MedusaError,
} from "@medusajs/framework/utils";
import {
  DocumentTemplate,
  GeneratedDocument,
  DocumentJob,
  DocumentUploadOrphan,
  DocumentContinuation,
} from "./models";
import { createAsyncProviderRegistry } from "../../lib/job-registry";
import type { AsyncDocumentProvider, DocumentExecutionIdentity } from "../../lib/job-types";
import type { DocumentGenerationProvider } from "../../lib/types";
export type DocumentsModuleOptions = {
  admin?: { completion_toasts?: boolean };
  tags?: readonly DocumentTagDefinition[];
  providers?: AsyncDocumentProvider[];
  max_concurrency?: number;
  max_recovery_attempts?: number;
  max_bytes?: number;
  lease_ms?: number;
  max_duration_ms?: number;
  dispatch_timeout_ms?: number;
  cleanup_timeout_ms?: number;
  /** Delivery window from subscription registration. Parent workflow retention must cover it. */
  continuation_retention_ms?: number;
  private_storage_verified?: boolean;
};
export default class DocumentsModuleService extends MedusaService({
  DocumentTemplate,
  GeneratedDocument,
  DocumentJob,
  DocumentUploadOrphan,
  DocumentContinuation,
}) {
  declare protected __container__: {
    mantaGeneratedDocumentService: {
      update(
        input: { selector: { id: unknown }; data: Record<string, unknown> }[],
        context: Context,
      ): Promise<unknown[]>;
    };
  };
  declare protected baseRepository_: {
    serialize<T>(value: unknown): Promise<T>;
  };
  private readonly configuredTagDefinitions: readonly DocumentTagDefinition[];
  private readonly templateRuntime = new DocumentTemplateRuntime();
  get tagDefinitions(): readonly DocumentTagDefinition[] { return this.templateRuntime.tags(this.configuredTagDefinitions); }
  async ensureDocumentTemplates(): Promise<void> { await this.templateRuntime.load(); this.templateRuntime.tags(this.configuredTagDefinitions); }
  readonly jobProviders: ReadonlyMap<string, AsyncDocumentProvider>;
  readonly adminCompletionToasts: boolean;
  readonly maxConcurrency: number;
  readonly maxRecoveryAttempts: number;
  readonly maxBytes: number;
  readonly leaseMs: number;
  readonly maxDurationMs: number;
  readonly dispatchTimeoutMs: number;
  readonly cleanupTimeoutMs: number;
  readonly continuationRetentionMs: number;
  readonly __hooks = {
    onApplicationPrepareShutdown: async (): Promise<void> => {
      // Load on shutdown to avoid a service -> worker -> module registration cycle.
      const { prepareDocumentWorkerShutdown } = await import("../../lib/document-worker.js");
      await prepareDocumentWorkerShutdown(this, this.cleanupTimeoutMs);
    },
  };
  readonly privateStorageVerified: boolean;
  readonly documentProviders: ReadonlyMap<string, DocumentGenerationProvider>;
  constructor(
    dependencies: Record<string, unknown>,
    options: DocumentsModuleOptions = {},
  ) {
    super(...arguments);
    if (options.admin?.completion_toasts !== undefined && typeof options.admin.completion_toasts !== "boolean")
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid Documents option admin.completion_toasts");
    this.adminCompletionToasts = options.admin?.completion_toasts ?? true;
    this.configuredTagDefinitions = Object.freeze(defineDocumentTags(options.tags ?? []).map(tag => Object.freeze({ ...tag, label: tag.label.trim() })));
    this.privateStorageVerified = options.private_storage_verified === true;
    this.documentProviders = new Map();
    if (options.providers?.some(provider => provider.id === TEMPLATE_PROVIDER_ID)) throw new MedusaError(MedusaError.Types.INVALID_DATA, `Reserved document provider ID: ${TEMPLATE_PROVIDER_ID}`);
    this.jobProviders = createAsyncProviderRegistry([this.templateRuntime.provider, ...(options.providers ?? [])]);
    for (const [name, value, min, max] of [
      ["max_concurrency", options.max_concurrency ?? 2, 1, 100],
      ["max_recovery_attempts", options.max_recovery_attempts ?? 2, 0, 100],
      ["max_bytes", options.max_bytes ?? 512 * 1024 * 1024, 1, 2147483647],
      ["lease_ms", options.lease_ms ?? 30000, 3000, 3600000],
      ["max_duration_ms", options.max_duration_ms ?? 900000, 1000, 86400000],
      ["dispatch_timeout_ms", options.dispatch_timeout_ms ?? 250, 10, 1000],
      ["cleanup_timeout_ms", options.cleanup_timeout_ms ?? 5000, 10, 60000],
      ["continuation_retention_ms", options.continuation_retention_ms ?? 7 * 86400000, 1000, 365 * 86400000],
    ] as const) {
      if (!Number.isSafeInteger(value) || value < min || value > max)
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          `Invalid Documents option ${name}`,
        );
    }
    this.maxConcurrency = options.max_concurrency ?? 2;
    this.maxRecoveryAttempts = options.max_recovery_attempts ?? 2;
    this.maxBytes = options.max_bytes ?? 512 * 1024 * 1024;
    this.leaseMs = options.lease_ms ?? 30000;
    this.maxDurationMs = options.max_duration_ms ?? 900000;
    this.dispatchTimeoutMs = options.dispatch_timeout_ms ?? 250;
    this.cleanupTimeoutMs = options.cleanup_timeout_ms ?? 5000;
    this.continuationRetentionMs = options.continuation_retention_ms ?? 7 * 86400000;
  }

  /** Native Query derives these read method names from the prefixed DML entity,
   * while existing integrations use the DocumentJob service key. Preserve both contracts.
   */
  async listMantaDocumentJobs(...args: Parameters<this["listDocumentJobs"]>) {
    return await this.listDocumentJobs(...args);
  }
  async listAndCountMantaDocumentJobs(...args: Parameters<this["listAndCountDocumentJobs"]>) {
    return await this.listAndCountDocumentJobs(...args);
  }

  @InjectManager()
  async registerDocumentContinuation(
    data: {
      job_id: string;
      continuation_key: string;
      workflow_id: string;
      transaction_id: string;
      step_id: string;
    },
    @MedusaContext() context: Context = {},
  ) {
    const manager = context.manager as any;
    const [row] = await manager.execute(
      `insert into manta_document_continuation (id, job_id, continuation_key, workflow_id, transaction_id, step_id)
       values (?, ?, ?, ?, ?, ?)
       on conflict (continuation_key) where deleted_at is null do update set
         status = 'pending',
         acknowledged_at = case when manta_document_continuation.status in ('acknowledged','expired') then null else manta_document_continuation.acknowledged_at end,
         last_error = case when manta_document_continuation.status in ('acknowledged','expired') then null else manta_document_continuation.last_error end,
         created_at = case when manta_document_continuation.status in ('acknowledged','expired') then now() else manta_document_continuation.created_at end,
         updated_at = now()
       where manta_document_continuation.job_id = excluded.job_id
         and manta_document_continuation.workflow_id = excluded.workflow_id
         and manta_document_continuation.transaction_id = excluded.transaction_id
         and manta_document_continuation.step_id = excluded.step_id
       returning *`,
      [
        `dcont_${randomUUID()}`,
        data.job_id,
        data.continuation_key,
        data.workflow_id,
        data.transaction_id,
        data.step_id,
      ],
    );
    if (
      !row ||
      row.job_id !== data.job_id ||
      row.workflow_id !== data.workflow_id ||
      row.transaction_id !== data.transaction_id ||
      row.step_id !== data.step_id
    )
      throw new MedusaError(
        MedusaError.Types.CONFLICT,
        "Document continuation already belongs to another job or parent step",
      );
    return row;
  }

  @InjectManager()
  async hasDocumentContinuation(
    continuationKey: string,
    @MedusaContext() context: Context = {},
  ): Promise<boolean> {
    const manager = context.manager as any;
    const rows = await manager.execute(
      "select id from manta_document_continuation where continuation_key = ? and deleted_at is null limit 1",
      [continuationKey],
    );
    return rows.length > 0;
  }

  /** Keep the PostgreSQL row lock through native delivery and durable acknowledgement.
   * SKIP LOCKED avoids concurrent callbacks without a lease expiring during SDK work.
   */
  @InjectManager()
  @InjectTransactionManager()
  async withDocumentContinuation(
    id: string,
    handler: (waiter: any) => Promise<boolean>,
    @MedusaContext() context: Context = {},
  ): Promise<void> {
    const manager = context.transactionManager as any;
    const [waiter] = await manager.execute(
      "select * from manta_document_continuation where id = ? and status = 'pending' and deleted_at is null for update skip locked",
      [id],
    );
    if (!waiter) return;
    try {
      if (await handler(waiter)) {
        await this.acknowledgeDocumentContinuation(id, { ...context, manager });
        return;
      }
    } catch {
      // Native acceptance may be durable even if a callback throws. A later delivery
      // must confirm persisted invoke state before acknowledging that crash gap.
    }
    await this.deferDocumentContinuation(id, { ...context, manager });
  }

  /** Expiration is distinct from native acceptance. Keep the key for HTTP protection.
   * Registration time is stable; delivery failures intentionally rotate updated_at.
   */
  @InjectManager()
  @InjectTransactionManager()
  async expireDocumentContinuations(
    @MedusaContext() context: Context = {},
  ): Promise<{ id: string }[]> {
    const manager = context.transactionManager as any;
    return await manager.execute(
      "update manta_document_continuation set status = 'expired', last_error = 'CONTINUATION_RETENTION_EXPIRED', updated_at = now() where id in (select c.id from manta_document_continuation c left join manta_document_job j on j.id = c.job_id and j.deleted_at is null where c.status = 'pending' and c.deleted_at is null and (j.id is null or j.status in ('ready','failed','cancelled')) and c.created_at <= now() - (? * interval '1 millisecond') order by c.created_at asc, c.id asc limit 100 for update of c skip locked) returning id",
      [this.continuationRetentionMs],
    );
  }

  @InjectManager()
  async listPendingDocumentContinuations(
    jobId?: string,
    @MedusaContext() context: Context = {},
  ) {
    const manager = context.manager as any;
    return await manager.execute(
      "select c.* from manta_document_continuation c join manta_document_job j on j.id = c.job_id and j.deleted_at is null where c.deleted_at is null and c.status = 'pending' and j.status in ('ready','failed','cancelled')" +
        (jobId ? " and c.job_id = ?" : "") +
        " order by c.updated_at asc, c.id asc limit 100",
      jobId ? [jobId] : [],
    );
  }

  @InjectManager()
  async deferDocumentContinuation(
    id: string,
    @MedusaContext() context: Context = {},
  ) {
    const manager = context.manager as any;
    await manager.execute(
      "update manta_document_continuation set last_error = 'CONTINUATION_DELIVERY_PENDING', updated_at = now() where id = ? and status = 'pending'",
      [id],
    );
  }

  @InjectManager()
  async acknowledgeDocumentContinuation(
    id: string,
    @MedusaContext() context: Context = {},
  ) {
    const manager = context.manager as any;
    await manager.execute(
      "update manta_document_continuation set status = 'acknowledged', last_error = null, acknowledged_at = now(), updated_at = now() where id = ? and status = 'pending'",
      [id],
    );
  }

  @InjectManager()
  @InjectTransactionManager()
  async admitDocumentJob(
    data: Record<string, unknown>,
    @MedusaContext() context: Context = {},
  ) {
    const manager = context.transactionManager as any;
    await manager.execute("select pg_advisory_xact_lock(hashtext(?))", [
      `documents:${data.owner_scope}:${data.idempotency_key}`,
    ]);
    const rows = await manager.execute(
      "select * from manta_document_job where owner_scope = ? and idempotency_key = ? and deleted_at is null",
      [data.owner_scope, data.idempotency_key],
    );
    if (rows.length) {
      if (rows[0].fingerprint !== data.fingerprint)
        throw new MedusaError(
          MedusaError.Types.CONFLICT,
          "Idempotency key reused with a different document request",
        );
      return rows[0];
    }
    const created = await this.createDocumentJobs({ ...data, execution_version: 2, requested_by: normalizeDocumentRequester(data.requested_by), requested_at: new Date() } as never, context);
    await manager.flush?.();
    // Medusa create DTOs can omit database defaults. Admission must use the committed row,
    // otherwise an undefined status skips dispatch until the scheduled reconciler runs.
    const [persisted] = await manager.execute(
      "select * from manta_document_job where id = ?",
      [created.id],
    );
    return persisted;
  }

  @InjectManager()
  @InjectTransactionManager()
  async claimDocumentJob(
    id: string,
    attemptId: string,
    @MedusaContext() context: Context = {},
  ) {
    return this.claimDocumentJobForExecution(id, attemptId, undefined, context);
  }

  @InjectManager()
  @InjectTransactionManager()
  async claimDocumentJobForExecution(
    id: string,
    attemptId: string,
    expected: DocumentExecutionIdentity | undefined,
    @MedusaContext() context: Context = {},
  ) {
    const manager = context.transactionManager as any;
    await manager.execute(
      "select pg_advisory_xact_lock(hashtext('manta-document-job-capacity'))",
    );
    if (expected) {
      // Hold the row until the capacity/attempt update commits. A retry or old
      // broker delivery cannot change execution identity between check and claim.
      const matching = await manager.execute(
        "select id from manta_document_job where id = ? and execution_version = ?" +
          (expected.workflow_transaction_id === undefined ? "" : " and workflow_transaction_id is not distinct from ?") +
          " and deleted_at is null for update",
        [id, expected.execution_version, ...(expected.workflow_transaction_id === undefined ? [] : [expected.workflow_transaction_id])],
      );
      if (!matching.length) return null;
    }
    const exhausted = await manager.execute(
      "update manta_document_job set status = 'failed', error_code = 'WORKER_LOST', lease_expires_at = null, updated_at = now() where id = ? and deleted_at is null and cancel_requested = false and status in ('running','uploading') and (lease_expires_at is null or lease_expires_at <= now()) and recovery_count >= ? returning *",
      [id, this.maxRecoveryAttempts],
    );
    // Return the terminal transition so the caller drains native waiters even at capacity.
    if (exhausted[0]) return exhausted[0];
    const [{ count }] = await manager.execute(
      "select count(*)::int as count from manta_document_job where status in ('running','uploading') and lease_expires_at > now() and deleted_at is null",
    );
    if (count >= this.maxConcurrency) return null;
    const rows = await manager.execute(
      "update manta_document_job set status = 'running', attempt_id = ?, attempt_count = attempt_count + 1, recovery_count = recovery_count + case when status = 'queued' then 0 else 1 end, heartbeat_at = now(), lease_expires_at = now() + (? * interval '1 millisecond'), updated_at = now() where id = ? and deleted_at is null and cancel_requested = false and (status = 'queued' or (status in ('running','uploading') and (lease_expires_at is null or lease_expires_at <= now()))) returning *",
      [attemptId, this.leaseMs, id],
    );
    return rows[0] ?? null;
  }

  @InjectManager()
  @InjectTransactionManager()
  async fenceDocumentJob(
    id: string,
    attemptId: string,
    data: Record<string, unknown>,
    @MedusaContext() context: Context = {},
  ) {
    const manager = context.transactionManager as any;
    const rows = await manager.execute(
      "select *, (lease_expires_at > now()) as lease_valid from manta_document_job where id = ? and deleted_at is null for update",
      [id],
    );
    const job = rows[0];
    if (
      !job ||
      job.attempt_id !== attemptId ||
      !["running", "uploading"].includes(job.status) ||
      !job.lease_valid
    )
      throw new MedusaError(
        MedusaError.Types.CONFLICT,
        "Document attempt lease lost",
      );
    if (job.cancel_requested && data.status !== "cancelled")
      throw new MedusaError(
        MedusaError.Types.CONFLICT,
        "Document generation cancelled",
      );
    let values = data;
    if (data.heartbeat_at) {
      const [clock] = await manager.execute(
        "select now() as heartbeat_at, now() + (? * interval '1 millisecond') as lease_expires_at",
        [this.leaseMs],
      );
      values = {
        ...data,
        heartbeat_at: clock.heartbeat_at,
        lease_expires_at: clock.lease_expires_at,
      };
    }
    if (data.status === "ready" && data.file_id)
      values = { ...values, ready_event_pending: true };
    await this.updateDocumentJobs({ id, ...values } as never, context);
    if (data.status === "ready" && data.file_id)
      await manager.execute(
        "delete from manta_document_upload_orphan where job_id = ? and attempt_id = ? and file_id = ?",
        [id, attemptId, data.file_id],
      );
    await manager.flush?.();
    const [persisted] = await manager.execute(
      "select * from manta_document_job where id = ?",
      [id],
    );
    return persisted;
  }

  @InjectManager()
  @InjectTransactionManager()
  async controlDocumentJob(
    id: string,
    action: "cancel" | "retry",
    @MedusaContext() context: Context = {},
    requestedBy?: DocumentRequester,
  ) {
    const manager = context.transactionManager as any;
    const rows = await manager.execute(
      "select * from manta_document_job where id = ? and deleted_at is null for update",
      [id],
    );
    const job = rows[0];
    if (!job)
      throw new MedusaError(
        MedusaError.Types.NOT_FOUND,
        "Document job not found",
      );
    if (action === "cancel") {
      if (["ready", "failed", "cancelled"].includes(job.status)) return job;
      await this.updateDocumentJobs(
        {
          id,
          cancel_requested: true,
          ...(job.status === "queued" ? { status: "cancelled" as const } : {}),
        },
        context,
      );
      await manager.flush?.();
      const [persisted] = await manager.execute(
        "select * from manta_document_job where id = ?",
        [id],
      );
      return persisted;
    }
    if (!["failed", "cancelled"].includes(job.status))
      throw new MedusaError(
        MedusaError.Types.CONFLICT,
        "Only failed or cancelled jobs can be retried",
      );
    if (job.workflow_transaction_id && job.workflow_step_id !== "acknowledged")
      throw new MedusaError(
        MedusaError.Types.CONFLICT,
        "Previous native document transaction must be acknowledged before retry",
      );
    await this.updateDocumentJobs(
      {
        id,
        status: "queued",
        execution_version: 2,
        requested_by: normalizeDocumentRequester(requestedBy),
        requested_at: new Date(),
        recovery_count: 0,
        progress: null,
        cancel_requested: false,
        attempt_id: null,
        error_code: null,
        lease_expires_at: null,
        workflow_transaction_id: null,
        workflow_step_id: null,
      },
      context,
    );
    await manager.flush?.();
    const [persisted] = await manager.execute(
      "select * from manta_document_job where id = ?",
      [id],
    );
    return persisted;
  }

  @InjectManager()
  async listDocumentJobsForReconciliation(
    @MedusaContext() context: Context = {},
  ) {
    const manager = context.manager as any;
    return await manager.execute(
      "select * from manta_document_job where deleted_at is null and (status = 'queued' or (status in ('running','uploading') and (lease_expires_at is null or lease_expires_at <= now())) or (status in ('ready','failed','cancelled') and (upload_file_id is not null or workspace_path is not null or (workflow_transaction_id is not null and coalesce(workflow_step_id, '') <> 'acknowledged')))) order by case when status in ('running','uploading') then 0 when status = 'queued' then 1 else 2 end, updated_at asc, id asc limit 100",
    );
  }

  @InjectManager()
  async listPendingDocumentReadyEvents(
    jobId?: string,
    @MedusaContext() context: Context = {},
  ): Promise<{ id: string }[]> {
    const manager = context.manager as any;
    return await manager.execute(
      "select id from manta_document_job where status = 'ready' and file_id is not null and ready_event_pending = true and deleted_at is null" +
        (jobId ? " and id = ?" : "") + " order by updated_at asc, id asc limit 100",
      jobId ? [jobId] : [],
    );
  }

  /** The row lock serializes publishers. A crash after bus acceptance can replay
   * this event: subscribers must deduplicate their business effects by job_id.
   */
  @InjectManager()
  @InjectTransactionManager()
  async withDocumentReadyEvent(
    id: string,
    publish: (data: { job_id: string; file_id: string }) => Promise<unknown>,
    @MedusaContext() context: Context = {},
  ): Promise<void> {
    const manager = context.transactionManager as any;
    const [job] = await manager.execute(
      "select id, file_id from manta_document_job where id = ? and status = 'ready' and file_id is not null and ready_event_pending = true and deleted_at is null for update skip locked",
      [id],
    );
    if (!job) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // Bound inside the transaction so an unavailable bus releases the row lock.
      await Promise.race([
        publish({ job_id: job.id, file_id: job.file_id }),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error("Document ready event delivery timed out")), this.dispatchTimeoutMs ?? 250);
        }),
      ]);
      await manager.execute(
        "update manta_document_job set ready_event_pending = false, updated_at = now() where id = ?",
        [id],
      );
    } catch {
      // Rotate failures without losing the durable pending marker.
      await manager.execute("update manta_document_job set updated_at = now() where id = ?", [id]);
      // Do not throw: that would roll back the rotation. The pending flag is retried.
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  @InjectManager()
  async deferDocumentJobReconciliation(
    id: string,
    @MedusaContext() context: Context = {},
  ) {
    const manager = context.manager as any;
    await manager.execute(
      "update manta_document_job set updated_at = now() where id = ? and deleted_at is null",
      [id],
    );
  }

  @InjectManager()
  async listQueuedDocumentJobsForDispatch(
    @MedusaContext() context: Context = {},
  ) {
    const manager = context.manager as any;
    return await manager.execute(
      "select id from manta_document_job where status = 'queued' and deleted_at is null order by created_at asc, id asc limit ?",
      [this.maxConcurrency],
    );
  }

  @InjectManager()
  @InjectTransactionManager()
  async expireCancelledDocumentJob(
    id: string,
    @MedusaContext() context: Context = {},
  ) {
    const manager = context.transactionManager as any;
    return await manager.execute(
      "update manta_document_job set status = 'cancelled', updated_at = now(), lease_expires_at = null where id = ? and cancel_requested = true and status in ('running','uploading') and (lease_expires_at is null or lease_expires_at <= now()) returning *",
      [id],
    );
  }

  @InjectManager()
  async clearDocumentUpload(
    id: string,
    key: string,
    @MedusaContext() context: Context = {},
  ) {
    const manager = context.manager as any;
    await manager.execute(
      "update manta_document_job set upload_file_id = null, updated_at = now() where id = ? and upload_file_id = ?",
      [id, key],
    );
  }

  @InjectManager()
  @InjectTransactionManager()
  async prepareDocumentJobDispatch(
    id: string,
    @MedusaContext() context: Context = {},
  ) {
    const manager = context.transactionManager as any;
    const rows = await manager.execute(
      "select * from manta_document_job where id = ? and status = 'queued' and deleted_at is null for update",
      [id],
    );
    if (!rows[0]) return null;
    const job = rows[0];
    const transactionId =
      job.workflow_transaction_id ?? `document-${randomUUID()}`;
    const [pending] = await manager.execute(
      "update manta_document_job set workflow_transaction_id = ?, workflow_step_id = null, updated_at = now() where id = ? returning *",
      [transactionId, id],
    );
    return pending;
  }

  @InjectManager()
  async acknowledgeDocumentJob(
    id: string,
    transactionId: string,
    @MedusaContext() context: Context = {},
  ) {
    const manager = context.manager as any;
    await manager.execute(
      "update manta_document_job set workflow_step_id = 'acknowledged', updated_at = now() where id = ? and workflow_transaction_id = ? and status in ('ready','failed','cancelled')",
      [id, transactionId],
    );
  }

  @InjectManager()
  async clearDocumentWorkspace(
    id: string,
    path: string,
    @MedusaContext() context: Context = {},
  ) {
    const manager = context.manager as any;
    await manager.execute(
      "update manta_document_job set workspace_path = null, updated_at = now() where id = ? and workspace_path = ?",
      [id, path],
    );
  }

  @InjectManager()
  async recordDocumentUpload(
    id: string,
    attemptId: string,
    key: string,
    @MedusaContext() context: Context = {},
  ) {
    const manager = context.manager as any;
    await manager.execute(
      "insert into manta_document_upload_orphan (id, job_id, attempt_id, file_id) values (?, ?, ?, ?) on conflict (job_id, attempt_id, file_id) where deleted_at is null do nothing",
      [`duorphan_${randomUUID()}`, id, attemptId, key],
    );
  }

  @InjectManager()
  async forgetDocumentUpload(
    id: string,
    attemptId: string,
    key: string,
    @MedusaContext() context: Context = {},
  ) {
    const manager = context.manager as any;
    await manager.execute(
      "delete from manta_document_upload_orphan where job_id = ? and attempt_id = ? and file_id = ?",
      [id, attemptId, key],
    );
  }

  @InjectManager()
  async listOrphanDocumentUploads(@MedusaContext() context: Context = {}) {
    const manager = context.manager as any;
    return await manager.execute(
      "select o.* from manta_document_upload_orphan o left join manta_document_job j on j.id = o.job_id and j.deleted_at is null where o.deleted_at is null and (j.id is null or j.attempt_id is distinct from o.attempt_id or j.status not in ('running','uploading') or j.lease_expires_at is null or j.lease_expires_at <= now()) order by o.updated_at asc limit 100",
    );
  }

  /** Serialize cleanup with a possibly still-committing ready publication. */
  @InjectManager()
  @InjectTransactionManager()
  async documentUploadCleanupState(
    id: string,
    attemptId: string,
    key: string,
    @MedusaContext() context: Context = {},
  ): Promise<"referenced" | "active" | "unreferenced"> {
    const manager = context.transactionManager as any;
    const [job] = await manager.execute(
      "select *, (lease_expires_at > now()) as lease_valid from manta_document_job where id = ? for update",
      [id],
    );
    if (job?.file_id === key) return "referenced";
    if (
      job?.attempt_id === attemptId &&
      ["running", "uploading"].includes(job.status) &&
      job.lease_valid
    ) {
      return "active";
    }
    return "unreferenced";
  }

  /** Fenced state transition: one row lock prevents a stale worker from overwriting another attempt. */
  @InjectManager()
  @InjectTransactionManager()
  async updateGenerationAttempt(
    data: Record<string, unknown>,
    expectedAttemptId: string,
    @MedusaContext() context: Context = {},
  ) {
    const manager = context.transactionManager as unknown as {
      execute(
        sql: string,
        bindings: unknown[],
      ): Promise<{ attempt_id: string }[]>;
    };
    const rows = await manager.execute(
      "select attempt_id from manta_generated_document where id = ? and deleted_at is null for update",
      [data.id],
    );
    if (rows.length !== 1 || rows[0].attempt_id !== expectedAttemptId)
      throw new MedusaError(
        MedusaError.Types.CONFLICT,
        "Document generation attempt superseded",
      );
    const { id, ...values } = data;
    const [updated] =
      await this.__container__.mantaGeneratedDocumentService.update(
        [{ selector: { id }, data: values }],
        context,
      );
    return await this.baseRepository_.serialize<
      import("../../lib/types").GeneratedDocument
    >(updated);
  }
}
