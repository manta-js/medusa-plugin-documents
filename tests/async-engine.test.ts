import { test } from "node:test";
import assert from "node:assert/strict";
import { DOCUMENT_READY_EVENT, submitDocumentJob } from "../src/async";

test("admission persists opaque input and dispatches without rendering", async () => {
  let generated = false;
  const emitted: unknown[] = [];
  let row: any;
  const service = {
    privateStorageVerified: true,
    jobProviders: new Map([
      [
        "fixture",
        {
          id: "fixture",
          formats: ["csv"],
          mimeTypes: { csv: "text/csv" },
          generate: async () => {
            generated = true;
          },
        },
      ],
    ]),
    admitDocumentJob: async (data: any) =>
      (row ??= {
        ...data,
        id: "djob_fixture",
        status: "queued",
        attempt_count: 0,
      }),
    prepareDocumentJobDispatch: async () => ({
      ...row,
      workflow_transaction_id: "tx",
    }),
    updateDocumentJobs: async (data: any) => Object.assign(row, data),
  };
  const container: any = {
    resolve: (key: string) =>
      key === "manta_documents"
        ? service
        : {
            run: async (...args: any[]) => {
              emitted.push(args);
            },
          },
  };
  const input = {
    provider_id: "fixture",
    format: "csv",
    filename: "result.csv",
    input: { manifest: "opaque" },
    owner_scope: "test",
    idempotency_key: "one",
  };
  const result = await submitDocumentJob(container, input);
  assert.equal(result.status, "queued");
  assert.equal(generated, false);
  assert.equal(emitted.length, 1);
  assert.deepEqual(row.input, input.input);
});

import { processDocumentJob, reconcileDocumentJobs } from "../src/async";
import { PassThrough, Readable } from "node:stream";
import { createHash } from "node:crypto";
function workerFixture(
  generate: (context: any) => Promise<any>,
  overrides: any = {},
) {
  const row: any = {
    id: "djob_test",
    provider_id: "fixture",
    format: "csv",
    input: {},
    filename: "result.csv",
    status: "queued",
    access: "private",
    checkpoint: null,
    cancel_requested: false,
    attempt_count: 0,
  };
  const events: any[] = [];
  const deleted: string[] = [];
  const buffers: Buffer[] = [];
  let uploads = 0;
  const service: any = {
    jobProviders: new Map([
      [
        "fixture",
        {
          id: "fixture",
          formats: ["csv"],
          mimeTypes: { csv: "text/csv" },
          generate,
        },
      ],
    ]),
    maxBytes: 100,
    leaseMs: 30000,
    maxDurationMs: 900000,
    cleanupTimeoutMs: 5000,
    claimDocumentJob: async (_id: string, attempt: string) => {
      if (row.status !== "queued") return null;
      Object.assign(row, {
        attempt_id: attempt,
        status: "running",
        lease_expires_at: new Date(Date.now() + 30000),
      });
      return { ...row };
    },
    retrieveDocumentJob: async () => ({ ...row }),
    fenceDocumentJob: async (_id: string, attempt: string, data: any) => {
      if (
        attempt !== row.attempt_id ||
        (row.cancel_requested && data.status !== "cancelled")
      )
        throw new Error("fence rejected");
      Object.assign(row, data);
      if (data.status === "ready") row.ready_event_pending = true;
      return { ...row };
    },
    listPendingDocumentReadyEvents: async () => row.ready_event_pending ? [{ id: row.id }] : [],
    withDocumentReadyEvent: async (_id: string, handler: any) => {
      if (!row.ready_event_pending || row.status !== "ready" || !row.file_id) return;
      await handler({ job_id: row.id, file_id: row.file_id });
      row.ready_event_pending = false;
    },
    recordDocumentUpload: async () => {},
    documentUploadCleanupState: async (
      _id: string,
      attempt: string,
      key: string,
    ) => {
      if (row.file_id === key) return "referenced";
      if (
        row.attempt_id === attempt &&
        ["running", "uploading"].includes(row.status) &&
        new Date(row.lease_expires_at).getTime() > Date.now()
      )
        return "active";
      return "unreferenced";
    },
    forgetDocumentUpload: async () => {},
    listOrphanDocumentUploads: async () => [],
    listQueuedDocumentJobsForDispatch: async () => [],
    clearDocumentWorkspace: async (_id: string, path: string) => {
      if (row.workspace_path === path) row.workspace_path = null;
    },
    clearDocumentUpload: async (_id: string, key: string) => {
      if (row.upload_file_id === key) row.upload_file_id = null;
    },
    prepareDocumentJobDispatch: async () => ({
      ...row,
      workflow_transaction_id: "tx",
    }),
    updateDocumentJobs: async (data: any) => Object.assign(row, data),
    ...overrides,
  };
  const files = {
    getUploadStream: async () => {
      uploads++;
      const writeStream = new PassThrough();
      writeStream.on("data", (chunk) => buffers.push(Buffer.from(chunk)));
      const promise = new Promise((resolve, reject) => {
        writeStream.on("finish", () => resolve({ key: "file-key" }));
        writeStream.on("error", reject);
      });
      return { fileKey: "file-key", promise, writeStream };
    },
    deleteFiles: async (key: string) => {
      deleted.push(key);
    },
  };
  const warnings: unknown[] = [];
  const container: any = {
    resolve: (key: string) =>
      key === "manta_documents"
        ? service
        : key === "event_bus"
          ? { emit: async (event: any) => { events.push(event); } }
        : key === "file"
          ? files
          : key === "logger"
            ? {
                error: (...args: any[]) => warnings.push(args),
                warn: (...args: any[]) => warnings.push(args),
              }
            : { setStepSuccess: async () => {} },
  };
  return {
    container,
    events,
    row,
    service,
    files,
    deleted,
    buffers,
    uploads: () => uploads,
    warnings,
  };
}
test("worker streams bytes, publishes checksum only after complete upload, and reports durable progress", async () => {
  const f = workerFixture(async (ctx) => {
    await ctx.reportProgress({ completed: 2, total: 2 });
    await ctx.saveCheckpoint({ cursor: 2 });
    return { stream: Readable.from(["a,b\n", "1,2\n"]), mime_type: "text/csv" };
  });
  const result = await processDocumentJob(f.container, f.row.id);
  assert.equal(result?.status, "ready");
  assert.equal(result?.file_id, "file-key");
  assert.equal(result?.byte_size, 8);
  assert.equal(
    result?.checksum,
    createHash("sha256").update("a,b\n1,2\n").digest("hex"),
  );
  assert.deepEqual(f.row.checkpoint, { cursor: 2 });
  assert.equal(f.row.progress.completed, 2);
  assert.deepEqual(f.deleted, []);
  assert.equal(await processDocumentJob(f.container, f.row.id), null);
});
test("byte limit rejects partial output, preserves original error, and cleans own upload", async () => {
  const f = workerFixture(async () => ({
    stream: Readable.from(["too large"]),
    mime_type: "text/csv",
  }));
  f.service.maxBytes = 2;
  await assert.rejects(
    processDocumentJob(f.container, f.row.id),
    /configured byte limit/,
  );
  assert.equal(f.row.status, "failed");
  assert.deepEqual(f.events, []);
  assert.equal(f.row.file_id, undefined);
  assert.deepEqual(f.deleted, ["file-key"]);
});
test("provider failure is preserved without attempting upload", async () => {
  const original = new Error("provider-specific failure");
  const f = workerFixture(async () => {
    throw original;
  });
  await assert.rejects(
    processDocumentJob(f.container, f.row.id),
    (error) => error === original,
  );
  assert.equal(f.row.status, "failed");
  assert.deepEqual(f.events, []);
  assert.equal(f.uploads(), 0);
});
test("cancellation during generation prevents publication and records cancellation", async () => {
  const f = workerFixture(async () => {
    f.row.cancel_requested = true;
    return { stream: Readable.from(["data"]), mime_type: "text/csv" };
  });
  await assert.rejects(
    processDocumentJob(f.container, f.row.id),
    /fence rejected/,
  );
  assert.equal(f.row.status, "cancelled");
  assert.deepEqual(f.events, []);
  assert.equal(f.uploads(), 0);
});
test("superseded worker never overwrites newer attempt and removes its own completed upload", async () => {
  const f = workerFixture(async () => ({
    stream: Readable.from(["data"]),
    mime_type: "text/csv",
  }));
  const upload = f.files.getUploadStream;
  let entered = false;
  f.files.getUploadStream = async () => {
    entered = true;
    const result = await upload();
    result.writeStream.on("finish", () => {
      f.row.attempt_id = "new-attempt";
    });
    return result;
  };
  await assert.rejects(
    processDocumentJob(f.container, f.row.id),
    /fence rejected/,
  );
  assert.equal(entered, true);
  assert.equal(f.row.attempt_id, "new-attempt");
  assert.equal(f.row.status, "uploading");
  assert.deepEqual(f.deleted, ["file-key"]);
});
test("reconciler re-emits queued admission gap and expires cancelled stale leases", async () => {
  const events: any[] = [];
  const expired: string[] = [];
  const dispatched: any[] = [];
  const service = {
    prepareDocumentJobDispatch: async () => ({ workflow_transaction_id: "tx" }),
    listOrphanDocumentUploads: async () => [],
    listDocumentJobsForReconciliation: async () => [
      { id: "queued", status: "queued", attempt_count: 0 },
      {
        id: "cancelled-stale",
        status: "running",
        cancel_requested: true,
        lease_expires_at: new Date(0),
      },
    ],
    updateDocumentJobs: async () => {},
    expireCancelledDocumentJob: async (id: string) => expired.push(id),
  };
  const container: any = {
    resolve: (key: string) =>
      key === "manta_documents"
        ? service
        : key === "event_bus"
          ? { emit: async (event: any) => events.push(event) }
          : { run: async (...args: any[]) => dispatched.push(args) },
  };
  await reconcileDocumentJobs(container);
  assert.equal(dispatched.length, 1);
  assert.equal(events[0].data.job_id, "queued");
  assert.deepEqual(expired, ["cancelled-stale"]);
});
test("reconciler creates missing durable execution for a cancellation committed before dispatch", async () => {
  let callbacks = 0;
  let started = 0;
  let acknowledged: unknown;
  const service = {
    listOrphanDocumentUploads: async () => [],
    listDocumentJobsForReconciliation: async () => [
      {
        id: "cancelled",
        status: "cancelled",
        workflow_transaction_id: "cancelled-0",
      },
    ],
    acknowledgeDocumentJob: async (...args: any[]) => {
      acknowledged = args;
    },
  };
  const engine = {
    setStepSuccess: async () => {
      if (++callbacks === 1) throw new Error("execution not created");
    },
    run: async (name: string, options: any) => {
      assert.equal(name, "manta-document-job");
      assert.equal(options.transactionId, "cancelled-0");
      assert.deepEqual(options.input, { job_id: "cancelled" });
      started++;
    },
  };
  const container: any = {
    resolve: (key: string) => (key === "manta_documents" ? service : engine),
  };
  await reconcileDocumentJobs(container);
  assert.equal(callbacks, 2);
  assert.equal(started, 1);
  assert.deepEqual(acknowledged, ["cancelled", "cancelled-0"]);
});
test("oversized checkpoint fails generation without invoking File", async () => {
  const f = workerFixture(async (ctx) => {
    await ctx.saveCheckpoint({
      items: Array.from({ length: 20 }, () => "x".repeat(60000)),
    });
    return { stream: Readable.from(["data"]), mime_type: "text/csv" };
  });
  await assert.rejects(
    processDocumentJob(f.container, f.row.id),
    /checkpoint exceeds 1 MiB/,
  );
  assert.equal(f.row.status, "failed");
  assert.deepEqual(f.events, []);
  assert.equal(f.uploads(), 0);
});
test("admission defers provider-specific validation to the worker", async () => {
  let validated = false;
  const service = {
    privateStorageVerified: true,
    jobProviders: new Map([
      [
        "fixture",
        {
          formats: ["csv"],
          validate: async () => {
            validated = true;
          },
        },
      ],
    ]),
    admitDocumentJob: async (data: any) => ({
      ...data,
      id: "light",
      status: "queued",
      attempt_count: 0,
    }),
    prepareDocumentJobDispatch: async () => ({
      workflow_transaction_id: "light-0",
    }),
  };
  const container: any = {
    resolve: (key: string) =>
      key === "manta_documents" ? service : { run: async () => {} },
  };
  await submitDocumentJob(container, {
    provider_id: "fixture",
    format: "csv",
    filename: "result.csv",
    input: {},
    owner_scope: "test",
    idempotency_key: "light",
  });
  assert.equal(validated, false);
});
test("worker validates provider input before invoking the renderer", async () => {
  let generated = false;
  const failure = new Error("fixture contract invalid");
  const f = workerFixture(async () => {
    generated = true;
    return { stream: Readable.from(["data"]), mime_type: "text/csv" };
  });
  f.service.jobProviders.get("fixture").validate = async () => {
    throw failure;
  };
  await assert.rejects(
    processDocumentJob(f.container, f.row.id),
    (error) => error === failure,
  );
  assert.equal(generated, false);
  assert.equal(f.row.status, "failed");
  assert.deepEqual(f.events, []);
  assert.equal(f.uploads(), 0);
});

import { mkdir, writeFile, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("a reclaimed worker removes the crashed attempt workspace before rendering", async () => {
  const stale = join(
    tmpdir(),
    "prior-worker-root",
    "manta-document-jobs",
    "djob_test",
    "stale-attempt",
  );
  await mkdir(stale, { recursive: true, mode: 0o700 });
  await writeFile(join(stale, "partial.csv"), "unfinished");
  let currentWorkspace: string | undefined;
  const f = workerFixture(async (ctx) => {
    await assert.rejects(access(stale));
    currentWorkspace = ctx.workspacePath;
    await writeFile(join(ctx.workspacePath, "partial.csv"), "complete");
    return {
      path: join(ctx.workspacePath, "partial.csv"),
      mime_type: "text/csv",
    };
  });
  f.row.workspace_path = stale;
  await processDocumentJob(f.container, f.row.id);
  assert.equal(f.row.status, "ready");
  assert.equal(f.row.workspace_path, null);
  await assert.rejects(access(currentWorkspace!));
});
test("cooperative stalled generation times out and releases its attempt", async () => {
  const f = workerFixture(
    async (ctx) =>
      new Promise((_resolve, reject) => {
        const watchdog = setTimeout(
          () => reject(new Error("test watchdog expired")),
          2000,
        );
        ctx.signal.addEventListener(
          "abort",
          () => {
            clearTimeout(watchdog);
            reject(ctx.signal.reason);
          },
          { once: true },
        );
      }),
  );
  f.service.maxDurationMs = 200;
  await assert.rejects(
    processDocumentJob(f.container, f.row.id),
    /configured maximum duration/,
  );
  assert.equal(f.row.status, "failed");
  assert.deepEqual(f.events, []);
  assert.equal(f.row.error_code, "GENERATION_TIMEOUT");
  assert.equal(f.uploads(), 0);
});
test("an upload promise that never settles cannot hold a timed-out job open", async () => {
  const f = workerFixture(async () => ({
    stream: Readable.from(["data"]),
    mime_type: "text/csv",
  }));
  f.service.maxDurationMs = 200;
  const upload = f.files.getUploadStream;
  let entered = false;
  f.files.getUploadStream = async () => {
    entered = true;
    const result = await upload();
    result.promise.catch(() => undefined);
    return { ...result, promise: new Promise(() => {}) };
  };
  await assert.rejects(
    processDocumentJob(f.container, f.row.id),
    /configured maximum duration/,
  );
  assert.equal(f.row.status, "failed");
  assert.deepEqual(f.events, []);
  assert.equal(f.row.error_code, "GENERATION_TIMEOUT");
  assert.equal(entered, true);
  assert.deepEqual(f.deleted, ["file-key"]);
  assert.equal(f.row.upload_file_id, null);
  assert.equal(f.row.workspace_path, null);
});
test("a failed pipeline preserves its original error even when File completion never settles", async () => {
  const f = workerFixture(async () => ({
    stream: Readable.from(["oversized"]),
    mime_type: "text/csv",
  }));
  f.service.maxDurationMs = 200;
  f.service.maxBytes = 2;
  const upload = f.files.getUploadStream;
  let entered = false;
  f.files.getUploadStream = async () => {
    entered = true;
    const result = await upload();
    result.promise.catch(() => undefined);
    return { ...result, promise: new Promise(() => {}) };
  };
  await assert.rejects(
    processDocumentJob(f.container, f.row.id),
    /configured byte limit/,
  );
  assert.equal(entered, true);
  assert.equal(f.row.status, "failed");
  assert.deepEqual(f.events, []);
  assert.equal(f.row.error_code, "GENERATION_FAILED");
  assert.deepEqual(f.deleted, ["file-key"]);
});
test("admission returns its queued outbox row when the workflow engine never answers", async () => {
  const service = {
    privateStorageVerified: true,
    dispatchTimeoutMs: 20,
    jobProviders: new Map([["fixture", { formats: ["csv"] }]]),
    admitDocumentJob: async (data: any) => ({
      ...data,
      id: "queued-hang",
      status: "queued",
      attempt_count: 0,
    }),
    prepareDocumentJobDispatch: async () => ({
      workflow_transaction_id: "queued-hang-0",
    }),
  };
  const container: any = {
    resolve: (key: string) =>
      key === "manta_documents"
        ? service
        : key === "logger"
          ? { warn: () => {} }
          : { run: async () => new Promise(() => {}) },
  };
  let watchdog: ReturnType<typeof setTimeout>;
  const result = await Promise.race([
    submitDocumentJob(container, {
      provider_id: "fixture",
      format: "csv",
      filename: "result.csv",
      input: {},
      owner_scope: "test",
      idempotency_key: "hang",
    }),
    new Promise<never>((_resolve, reject) => {
      watchdog = setTimeout(
        () => reject(new Error("admission watchdog expired")),
        1000,
      );
    }),
  ]).finally(() => clearTimeout(watchdog!));
  assert.equal(result.id, "queued-hang");
  assert.equal(result.status, "queued");
});
test("a File allocation that never answers is bounded by the attempt deadline", async () => {
  const f = workerFixture(async () => ({
    stream: Readable.from(["data"]),
    mime_type: "text/csv",
  }));
  f.service.maxDurationMs = 200;
  f.files.getUploadStream = async () =>
    new Promise((_resolve, reject) =>
      setTimeout(() => reject(new Error("allocation watchdog expired")), 2000),
    );
  let watchdog: ReturnType<typeof setTimeout>;
  await assert.rejects(
    Promise.race([
      processDocumentJob(f.container, f.row.id),
      new Promise<never>((_resolve, reject) => {
        watchdog = setTimeout(
          () => reject(new Error("outer watchdog expired")),
          1000,
        );
      }),
    ]).finally(() => clearTimeout(watchdog!)),
    /configured maximum duration/,
  );
  assert.equal(f.row.error_code, "GENERATION_TIMEOUT");
  assert.equal(f.row.status, "failed");
  assert.deepEqual(f.events, []);
});
test("a hanging File deletion leaves a durable cleanup reference and does not hide the original failure", async () => {
  const f = workerFixture(async () => ({
    stream: Readable.from(["oversized"]),
    mime_type: "text/csv",
  }));
  f.service.maxBytes = 2;
  f.service.cleanupTimeoutMs = 50;
  f.files.deleteFiles = async () =>
    new Promise((resolve) => setTimeout(resolve, 2000));
  let watchdog: ReturnType<typeof setTimeout>;
  await assert.rejects(
    Promise.race([
      processDocumentJob(f.container, f.row.id),
      new Promise<never>((_resolve, reject) => {
        watchdog = setTimeout(
          () => reject(new Error("cleanup watchdog expired")),
          1000,
        );
      }),
    ]).finally(() => clearTimeout(watchdog!)),
    /configured byte limit/,
  );
  assert.equal(f.row.upload_file_id, "file-key");
  assert.equal(f.row.status, "failed");
  assert.deepEqual(f.events, []);
});
test("a late File allocation has its own durable cleanup ledger after a newer attempt starts", async () => {
  const f = workerFixture(async () => ({
    stream: Readable.from(["data"]),
    mime_type: "text/csv",
  }));
  f.service.maxDurationMs = 200;
  f.service.cleanupTimeoutMs = 50;
  const upload = await f.files.getUploadStream();
  let completeAllocation!: (value: any) => void;
  f.files.getUploadStream = async () =>
    new Promise((resolve) => {
      completeAllocation = resolve;
    });
  const ledger: any[] = [];
  f.service.recordDocumentUpload = async (
    job_id: string,
    attempt_id: string,
    file_id: string,
  ) => {
    ledger.push({ id: "orphan", job_id, attempt_id, file_id });
  };
  f.service.forgetDocumentUpload = async () => {
    ledger.splice(0);
  };
  f.files.deleteFiles = async () => {
    throw new Error("File backend offline");
  };
  await assert.rejects(
    processDocumentJob(f.container, f.row.id),
    /configured maximum duration/,
  );
  const originalAttempt = f.row.attempt_id;
  f.row.attempt_id = "new-attempt";
  f.row.status = "running";
  completeAllocation(upload);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0].attempt_id, originalAttempt);
  assert.equal(ledger[0].file_id, "file-key");
  assert.equal(f.row.attempt_id, "new-attempt");
  assert.equal(f.row.upload_file_id, undefined);
  f.service.listOrphanDocumentUploads = async () => [...ledger];
  f.service.listDocumentJobsForReconciliation = async () => [];
  f.files.deleteFiles = async (key) => {
    f.deleted.push(key);
  };
  await reconcileDocumentJobs(f.container);
  assert.equal(ledger.length, 0);
  assert.deepEqual(f.deleted, ["file-key"]);
  assert.equal(f.row.attempt_id, "new-attempt");
});
test("ready publication returns even if native workflow acknowledgement stalls", async () => {
  const f = workerFixture(async () => ({
    stream: Readable.from(["data"]),
    mime_type: "text/csv",
  }));
  f.service.cleanupTimeoutMs = 50;
  f.row.workflow_transaction_id = "ack-stalled";
  const resolve = f.container.resolve;
  f.container.resolve = (key: string) =>
    key === "workflows"
      ? { setStepSuccess: async () => new Promise(() => {}) }
      : resolve(key);
  let watchdog: ReturnType<typeof setTimeout>;
  const result = await Promise.race([
    processDocumentJob(f.container, f.row.id),
    new Promise<never>((_resolve, reject) => {
      watchdog = setTimeout(
        () => reject(new Error("ack watchdog expired")),
        1000,
      );
    }),
  ]).finally(() => clearTimeout(watchdog!));
  assert.equal(result?.status, "ready");
});
test("unicode download filenames never become filesystem artifact basenames", async () => {
  const f = workerFixture(async (ctx) => {
    await writeFile(ctx.outputPath, "complete");
    return { path: ctx.outputPath, mime_type: "text/csv" };
  });
  f.row.filename = "é".repeat(130) + ".csv";
  const result = await processDocumentJob(f.container, f.row.id);
  assert.equal(result?.status, "ready");
  assert.equal(result?.filename, f.row.filename);
});

import { symlink, readFile, rm } from "node:fs/promises";
test("workspace recovery refuses a substituted root symlink and leaves foreign files untouched", async () => {
  const holder = join(tmpdir(), "symlink-recovery-test");
  const target = join(holder, "foreign");
  const rootLink = join(holder, "manta-document-jobs");
  const attempt = join(target, "djob_test", "old-attempt");
  await mkdir(attempt, { recursive: true, mode: 0o700 });
  await writeFile(join(attempt, "sentinel"), "keep");
  await symlink(target, rootLink);
  const f = workerFixture(async () => ({
    stream: Readable.from(["data"]),
    mime_type: "text/csv",
  }));
  f.row.workspace_path = join(rootLink, "djob_test", "old-attempt");
  try {
    await assert.rejects(
      processDocumentJob(f.container, f.row.id),
      /symbolic document workspace/,
    );
    assert.equal(await readFile(join(attempt, "sentinel"), "utf8"), "keep");
    assert.equal(f.uploads(), 0);
  } finally {
    await rm(holder, { recursive: true, force: true });
  }
});

test("a pre-existing workspace root writable by other users is refused before rendering", async () => {
  const { mkdtemp, mkdir, chmod, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const directory = await mkdtemp(join(tmpdir(), "unsafe-document-root-"));
  const prior = process.env.TMPDIR;
  let rendered = false;
  try {
    const root = join(directory, "manta-document-jobs");
    await mkdir(root, { mode: 0o700 });
    await chmod(root, 0o777);
    process.env.TMPDIR = directory;
    const fixture = workerFixture(async () => {
      rendered = true;
      return { stream: Readable.from(["data"]), mime_type: "text/csv" };
    });
    await assert.rejects(
      processDocumentJob(fixture.container, "djob_test"),
      /private|permission|untrusted/i,
    );
    assert.equal(rendered, false);
  } finally {
    if (prior === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = prior;
    await rm(directory, { recursive: true, force: true });
  }
});

test("a lost ready-commit response never deletes the canonical File", async () => {
  const fixture = workerFixture(async () => ({
    stream: Readable.from(["complete"]),
    mime_type: "text/csv",
  }));
  const fence = fixture.service.fenceDocumentJob;
  fixture.service.fenceDocumentJob = async (...args: any[]) => {
    const result = await fence(...args);
    if (args[2].status === "ready") throw new Error("COMMIT_RESPONSE_LOST");
    return result;
  };
  let result: any;
  try {
    result = await processDocumentJob(fixture.container, fixture.row.id);
  } catch {
    /* inspect persisted outcome below */
  }
  assert.equal(fixture.row.status, "ready");
  assert.deepEqual(fixture.deleted, []);
  assert.equal(result?.file_id, "file-key");
  assert.deepEqual(fixture.events, [{ name: DOCUMENT_READY_EVENT, data: { job_id: fixture.row.id, file_id: "file-key" } }]);
});

test("orphan cleanup defers File deletion while the database ownership state is unknown", async () => {
  const fixture = workerFixture(async () => ({
    stream: Readable.from(["complete"]),
    mime_type: "text/csv",
  }));
  Object.assign(fixture.row, {
    status: "ready",
    file_id: "file-key",
    attempt_id: "published-attempt",
  });
  fixture.service.listOrphanDocumentUploads = async () => [
    {
      id: "orphan",
      job_id: fixture.row.id,
      attempt_id: "published-attempt",
      file_id: "file-key",
    },
  ];
  fixture.service.listDocumentJobsForReconciliation = async () => [];
  fixture.service.retrieveDocumentJob = async () => {
    throw new Error("DATABASE_UNAVAILABLE");
  };
  fixture.service.documentUploadCleanupState = async () => {
    throw new Error("DATABASE_UNAVAILABLE");
  };
  await reconcileDocumentJobs(fixture.container);
  assert.deepEqual(fixture.deleted, []);
});

test("finishing a generation wakes queued work without waiting for a cron tick", async () => {
  const f = workerFixture(async () => ({
    stream: Readable.from(["complete"]),
    mime_type: "text/csv",
  }));
  const emitted: any[] = [];
  const resolve = f.container.resolve;
  f.service.listQueuedDocumentJobsForDispatch = async () => [
    { id: "djob_next" },
  ];
  f.service.prepareDocumentJobDispatch = async () => {
    throw new Error("WORKFLOW_ALREADY_WAITING");
  };
  f.container.resolve = (key: string) =>
    key === "event_bus"
      ? {
          emit: async (event: any) => {
            emitted.push(event);
          },
        }
      : resolve(key);
  const result = await processDocumentJob(f.container, f.row.id);
  assert.equal(result?.status, "ready");
  assert.equal(
    emitted.some((event) => event.data.job_id === "djob_next"),
    true,
  );
});

test("a queued job is redelivered even when its waiting workflow cannot be redispatched", async () => {
  const f = workerFixture(async () => ({
    stream: Readable.from(["complete"]),
    mime_type: "text/csv",
  }));
  const emitted: any[] = [];
  const resolve = f.container.resolve;
  f.service.listDocumentJobsForReconciliation = async () => [f.row];
  f.service.prepareDocumentJobDispatch = async () => {
    throw new Error("WORKFLOW_ALREADY_WAITING");
  };
  f.container.resolve = (key: string) =>
    key === "event_bus"
      ? {
          emit: async (event: any) => {
            emitted.push(event);
          },
        }
      : resolve(key);
  await reconcileDocumentJobs(f.container);
  assert.equal(
    emitted.some((event) => event.data.job_id === f.row.id),
    true,
  );
});

test(
  "a suspended heartbeat aborts rendering before its lease can be reclaimed",
  { timeout: 5000 },
  async () => {
    let aborted = false;
    const f = workerFixture(
      async (ctx) =>
        new Promise((_resolve, reject) => {
          ctx.signal.addEventListener(
            "abort",
            () => {
              aborted = true;
              reject(ctx.signal.reason);
            },
            { once: true },
          );
        }),
      { leaseMs: 3000, maxDurationMs: 10000 },
    );
    const claim = f.service.claimDocumentJob;
    f.service.claimDocumentJob = async (...args: any[]) => {
      const row = await claim(...args);
      row.lease_expires_at = new Date(Date.now() + 3000);
      f.row.lease_expires_at = row.lease_expires_at;
      return row;
    };
    const fence = f.service.fenceDocumentJob;
    f.service.fenceDocumentJob = async (...args: any[]) =>
      args[2].heartbeat_at ? new Promise(() => {}) : fence(...args);
    const started = Date.now();
    await assert.rejects(
      processDocumentJob(f.container, f.row.id),
      /heartbeat.*timed out/i,
    );
    assert.equal(aborted, true);
    assert.ok(Date.now() - started < 3000);
    assert.equal(f.row.status, "failed");
  assert.deepEqual(f.events, []);
    assert.equal(f.uploads(), 0);
  },
);

test("ready jobs persist only native permanent public upload URLs, with visibility passed to File", async () => {
  for (const [access, allocationUrl, completionUrl, expected] of [
    ["public", "https://cdn.test/allocated.csv", "https://cdn.test/completed.csv", "https://cdn.test/allocated.csv"],
    ["public", undefined, "https://cdn.test/completed.csv", "https://cdn.test/completed.csv"],
    ["private", "https://files.test/private?X-Amz-Signature=secret", undefined, null],
    ["public", undefined, undefined, null],
    ["public", "javascript:alert(1)", undefined, null],
    ["public", "https://files.test/file?X-Amz-Signature=secret", undefined, null],
  ] as const) {
    const f = workerFixture(async () => ({ stream: Readable.from(["data"]), mime_type: "text/csv" }));
    f.row.access = access;
    const original = f.files.getUploadStream;
    f.files.getUploadStream = async (data?: any) => {
      assert.equal(data.access, access);
      const upload = await original();
      return { ...upload, url: allocationUrl, promise: upload.promise.then(() => ({ url: completionUrl })) };
    };
    const result = await processDocumentJob(f.container, f.row.id);
    assert.equal(result?.status, "ready");
    assert.equal(result?.public_url, expected);
    assert.equal(f.row.public_url, expected);
    // Replayed worker delivery cannot render/upload again or change the saved URL.
    await processDocumentJob(f.container, f.row.id);
    assert.equal(f.uploads(), 1);
    assert.equal(f.row.public_url, expected);
  }
});

test("a stale attempt cannot publish its native public URL", async () => {
  const f = workerFixture(async () => ({ stream: Readable.from(["data"]), mime_type: "text/csv" }));
  f.row.access = "public";
  const originalUpload = f.files.getUploadStream;
  f.files.getUploadStream = async () => ({ ...await originalUpload(), url: "https://cdn.test/stale.csv" });
  const originalFence = f.service.fenceDocumentJob;
  f.service.fenceDocumentJob = async (id: string, attempt: string, data: any) => {
    if (data.status === "ready") f.row.attempt_id = "replacement";
    return originalFence(id, attempt, data);
  };
  await assert.rejects(processDocumentJob(f.container, f.row.id), /fence rejected/);
  assert.equal(f.row.public_url, undefined);
  assert.notEqual(f.row.status, "ready");
});

test("public completion follows ready commit and File completion with minimal payload", async () => {
  const f = workerFixture(async () => ({ stream: Readable.from(["data"]), mime_type: "text/csv" }));
  await processDocumentJob(f.container, f.row.id);
  assert.equal(DOCUMENT_READY_EVENT, "document.ready");
  assert.deepEqual(f.events, [{ name: DOCUMENT_READY_EVENT, data: { job_id: f.row.id, file_id: "file-key" } }]);
  assert.equal(f.row.ready_event_pending, false);
});

test("completion broker outage preserves Ready and File, reconciler retries durable pending", async () => {
  const f = workerFixture(async () => ({ stream: Readable.from(["data"]), mime_type: "text/csv" }));
  const resolve = f.container.resolve;
  let offline = true;
  f.container.resolve = (key: string) => key === "event_bus" ? { emit: async (event: any) => {
    assert.equal(f.row.status, "ready");
    assert.equal(f.row.file_id, "file-key");
    if (offline) throw Error("broker offline");
    f.events.push(event);
  } } : resolve(key);
  await processDocumentJob(f.container, f.row.id);
  assert.equal(f.row.status, "ready");
  assert.equal(f.row.ready_event_pending, true);
  assert.deepEqual(f.deleted, []);
  offline = false;
  f.service.listDocumentJobsForReconciliation = async () => [];
  await reconcileDocumentJobs(f.container);
  assert.equal(f.events.length, 1);
  assert.equal(f.row.ready_event_pending, false);
});
