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
} from "./models";
import { createAsyncProviderRegistry } from "../../lib/job-registry";
import type { AsyncDocumentProvider } from "../../lib/job-types";
import type { DocumentJobAuthorizer } from "../../lib/job-authorization";
import type { DocumentGenerationProvider } from "../../lib/types";
export type DocumentsModuleOptions = {
  providers?: AsyncDocumentProvider[];
  max_concurrency?: number;
  max_bytes?: number;
  lease_ms?: number;
  max_duration_ms?: number;
  dispatch_timeout_ms?: number;
  cleanup_timeout_ms?: number;
  private_storage_verified?: boolean;
};
export default class DocumentsModuleService extends MedusaService({
  DocumentTemplate,
  GeneratedDocument,
  DocumentJob,
  DocumentUploadOrphan,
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
  readonly jobAuthorizers = new Map<string, DocumentJobAuthorizer>();
  registerJobAuthorizer(
    id: string,
    authorize: DocumentJobAuthorizer,
  ): Promise<void> {
    if (
      !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,199}$/.test(id) ||
      typeof authorize !== "function" ||
      this.jobAuthorizers.has(id)
    )
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Invalid or duplicate document job authorizer",
      );
    this.jobAuthorizers.set(id, authorize);
    return Promise.resolve();
  }
  readonly jobProviders: ReadonlyMap<string, AsyncDocumentProvider>;
  readonly maxConcurrency: number;
  readonly maxBytes: number;
  readonly leaseMs: number;
  readonly maxDurationMs: number;
  readonly dispatchTimeoutMs: number;
  readonly cleanupTimeoutMs: number;
  readonly privateStorageVerified: boolean;
  readonly documentProviders: ReadonlyMap<string, DocumentGenerationProvider>;
  constructor(
    dependencies: Record<string, unknown>,
    options: DocumentsModuleOptions = {},
  ) {
    super(...arguments);
    this.privateStorageVerified = options.private_storage_verified === true;
    this.documentProviders = new Map();
    this.jobProviders = createAsyncProviderRegistry(options.providers);
    for (const [name, value, min, max] of [
      ["max_concurrency", options.max_concurrency ?? 2, 1, 100],
      ["max_bytes", options.max_bytes ?? 512 * 1024 * 1024, 1, 2147483647],
      ["lease_ms", options.lease_ms ?? 30000, 3000, 3600000],
      ["max_duration_ms", options.max_duration_ms ?? 900000, 1000, 86400000],
      ["dispatch_timeout_ms", options.dispatch_timeout_ms ?? 250, 10, 1000],
      ["cleanup_timeout_ms", options.cleanup_timeout_ms ?? 5000, 10, 60000],
    ] as const) {
      if (!Number.isSafeInteger(value) || value < min || value > max)
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          `Invalid Documents option ${name}`,
        );
    }
    this.maxConcurrency = options.max_concurrency ?? 2;
    this.maxBytes = options.max_bytes ?? 512 * 1024 * 1024;
    this.leaseMs = options.lease_ms ?? 30000;
    this.maxDurationMs = options.max_duration_ms ?? 900000;
    this.dispatchTimeoutMs = options.dispatch_timeout_ms ?? 250;
    this.cleanupTimeoutMs = options.cleanup_timeout_ms ?? 5000;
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
    const created = await this.createDocumentJobs(data as never, context);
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
    const manager = context.transactionManager as any;
    await manager.execute(
      "select pg_advisory_xact_lock(hashtext('manta-document-job-capacity'))",
    );
    const [{ count }] = await manager.execute(
      "select count(*)::int as count from manta_document_job where status in ('running','uploading') and lease_expires_at > now() and deleted_at is null",
    );
    if (count >= this.maxConcurrency) return null;
    const rows = await manager.execute(
      "update manta_document_job set status = 'running', attempt_id = ?, attempt_count = attempt_count + 1, heartbeat_at = now(), lease_expires_at = now() + (? * interval '1 millisecond'), updated_at = now() where id = ? and deleted_at is null and cancel_requested = false and (status = 'queued' or (status in ('running','uploading') and (lease_expires_at is null or lease_expires_at <= now()))) returning *",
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
    await this.updateDocumentJobs(
      {
        id,
        status: "queued",
        cancel_requested: false,
        attempt_id: null,
        error_code: null,
        lease_expires_at: null,
        workflow_transaction_id: null,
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
      "select * from manta_document_job where deleted_at is null and (status = 'queued' or (status in ('running','uploading') and (lease_expires_at is null or lease_expires_at <= now())) or (status in ('ready','failed','cancelled') and (upload_file_id is not null or workspace_path is not null or (workflow_transaction_id is not null and coalesce(workflow_step_id, '') <> 'acknowledged')))) order by updated_at asc, id asc limit 100",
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
      job.workflow_transaction_id ?? `${id}-${job.attempt_count}`;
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
