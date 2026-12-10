# Operate generation workers

Run API and worker processes with the same application build and retained template versions, shared PostgreSQL, native durable Redis-backed Workflow Engine/Event Module and shared File storage. A process-local workflow/event adapter is useful for development but does not provide durable cross-process delivery. Keep exported template declarations under `src/documents/` and deploy the compiled application to both processes. Use [installation](/docs/medusa-plugins/documents/installation/) for setup.

## Set resource limits deliberately

| Documents option | Type | Presence | Default | What it controls |
| --- | --- | --- | --- | --- |
| `max_concurrency` | `number` | Optional | `2` | Global active generation capacity. It is not a RAM reservation or admission queue limit. |
| `max_recovery_attempts` | `number` | Optional | `2` | Automatic recoveries of abandoned work. It does not erase the total attempt history. |
| `max_bytes` | `number` | Optional | `536870912` | Final artifact upload bytes. Provider limits may be lower. |
| `lease_ms` | `number` | Optional | `30000` | Time before abandoned work can be recovered. |
| `max_duration_ms` | `number` | Optional | `900000` | Generation deadline. It does not sandbox synchronous application code. |
| `dispatch_timeout_ms` | `number` | Optional | `250` | Bounded wait for delivery/dispatch operations. |
| `cleanup_timeout_ms` | `number` | Optional | `5000` | Bounded cleanup and shutdown work. |
| `continuation_retention_ms` | `number` | Optional | `604800000` | Retention window for pending parent-workflow continuations. |
| `private_storage_verified` | `boolean` | Optional | `false` | Operator confirmation of actual private File isolation. |

Use a private worker `TMPDIR` with sufficient space, trusted ownership and restrictive permissions. Generated artifacts can exist temporarily before File upload. Set disk and process-tree memory limits for the application; byte limits and renderer heap limits do not cap all native/image memory.

XLSX workbooks with images can retain substantial workbook/ZIP data even when their source is paged. React PDF creates a layout tree. Choose limits using the application's real templates, fonts, image sizes and datasets rather than assuming a constant-memory renderer.

## Follow and recover work

Check document status and sanitized errors through the Admin or HTTP API. The job is persisted before worker dispatch. If delivery is temporarily unavailable, it remains queued for reconciliation rather than losing its request.

New jobs and new retry cycles execute in a versioned native Medusa workflow. Its asynchronous render step uses the native Redis engine's waiting retries, at five-second intervals, to drive work and recover an abandoned execution. A server-only process admits the job without rendering; a worker executes it. Waiting retries may overlap a still-running callback, so PostgreSQL still limits document rendering capacity and fences each attempt's File publication. These resource and file-ownership checks are separate from native workflow checkpoints.

After a process crash, recovery can require lease expiry and the next native retry. Infrastructure failures during finalization leave the native step waiting rather than exhausting a short retry count and stranding a completed document. The installed reconciler runs every minute to repair admission dispatch, external File cleanup and parent-workflow delivery when systems were unavailable. Investigate jobs that remain queued, repeat worker-loss errors or fail storage cleanup. Fix provider/storage/resource problems before pressing Retry. A retry preserves the saved request and cannot correct an invalid template input.

Native waiting retries have a cost proportional to the number of waiting jobs. `max_concurrency` bounds active renderers, not the queue length. Measure queue size and database/Redis activity for the intended deployment; this package does not promise an unlimited queue or a fixed start-time SLA.

Cancellation is cooperative for in-process providers. Isolated adapters can terminate their child. Configure service shutdown to stop the whole rendering process tree, not only an API parent while leaving descendants alive.

The scheduled entry point calls `reconcileDocumentJobs`. Normal installation registers it and retains the legacy worker subscriber for existing jobs. New execution does not use Event Bus messages as its render scheduler or manually complete an empty waiting workflow. Event Bus remains in use for the public `document.ready` event and legacy compatibility. Applications do not need a separate polling cron to drive ordinary generation.

## Upgrade running installations

The execution-version migration is additive. Existing jobs retain version 1 and finish through their original workflow and subscriber. New admissions and retry cycles use version 2; no in-flight workflow definition is replaced. Existing ready records and File identifiers remain intact.

Back up the database and File objects, apply the migrations, and deploy matching API/worker builds together. Keep the legacy workflow/subscriber available until old jobs have finished. Do not mix workers that do not know the new workflow with new admissions, or roll back to an older executable while version-2 jobs are in flight. Keeping the migration's column on rollback protects history; it does not make an older worker understand a newer workflow.

## Continue parent workflows safely

Use `submitDocumentJobStep` and, when needed, `awaitDocumentJobStep` inside a stored native workflow. Keep the parent workflow's `retentionTime` in seconds at least as long as `continuation_retention_ms / 1000`. For the default seven-day window, use at least `604800` seconds.

Ready resumes the waiting step with file metadata. Failed/cancelled documents fail it. A native engine outage can delay delivery; the pending continuation is retried. Expired continuations are not an outgoing webhook queue. Application notification/webhook steps must provide their own authorization, idempotency and delivery behavior.

## Preserve storage and history

Back up document records and native File objects together. Database updates and external File writes are not one cross-system transaction, so operate the reconciler and monitor failed cleanup after interruptions. Keep sufficient temporary and final-storage capacity during recovery.

The plugin does not define business retention, automatically purge old ready documents or revoke copied storage signatures. Implement those policies in the application/storage integration. Drain or cancel work before removing plugin configuration, retain required records/files and do not use destructive migration rollback as a cleanup shortcut.

## Request limits when sending images

The application's HTTP body parser and any reverse proxy apply their limits before Documents receives a request. Large embedded images can receive an HTTP413 even when the provider's JSON limit is higher. Prefer loading trusted product images in an application server action. If an Admin integration intentionally submits those bytes over HTTP, configure its targeted native request-body limit and retain the Documents/provider byte limits. Do not remove authentication or make the whole application's upload size unbounded.

## Progressive catalogue sources

The asynchronous CSV/XLSX adapters accept server-owned row/cell/image budgets. A small snapshot reference keeps the job request bounded; the application source loads a page at a time and uses the provided cancellation signal. XLSX streaming mode commits rows and refuses images. Illustrated XLSX uses document mode, which retains workbook data even when the source is paged. Optional Linux renderer RSS sampling is a termination guard with possible overshoot, not an OS memory limit or process-tree accounting. See [large catalogues](recipes/large-catalogue.md) for the complete recipe and default budgets.
