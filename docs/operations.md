# Operate generation workers

Run API and worker processes with the same application build and retained template versions, shared PostgreSQL, native durable Redis-backed Workflow Engine/Event Module and shared File storage. A process-local workflow/event adapter is useful for development but does not provide durable cross-process delivery. Keep exported template declarations under `src/documents/` and deploy the compiled application to both processes. Use [installation](installation.md) for setup.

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
| `private_download_links` | `boolean` | Optional | `true` | Permit private links through native File. Disable for Local File storage outside public/static access; authenticated Download remains available. |
| `private_storage_verified` | `boolean` | Optional | `false` | Operator confirmation of actual private File isolation. |

Use a private worker `TMPDIR` with sufficient space, trusted ownership and restrictive permissions. Generated artifacts can exist temporarily before File upload. Set disk and process-tree memory limits for the application; byte limits and renderer heap limits do not cap all native/image memory.

XLSX workbooks with images can retain substantial workbook/ZIP data even when their source is paged. React PDF creates a layout tree. Choose limits using the application's real templates, fonts, image sizes and datasets rather than assuming a constant-memory renderer.

## Follow and recover work

Check document status and sanitized errors through the Admin or HTTP API. The job is persisted before worker dispatch. If delivery is temporarily unavailable, it remains queued for reconciliation rather than losing its request. Completion wakes queued work, and the installed reconciler runs every minute to repair interrupted delivery and abandoned attempts.

After a process crash, recovery can require lease expiry plus the reconciliation interval. Investigate jobs that remain queued, repeat worker-loss errors or fail storage cleanup. Fix provider/storage/resource problems before pressing Retry. A retry preserves the saved request and cannot correct an invalid template input.

Cancellation is cooperative for in-process providers. Isolated adapters can terminate their child. Configure service shutdown to stop the whole rendering process tree, not only an API parent while leaving descendants alive.

The scheduled entry point calls `reconcileDocumentJobs`. Normal installation registers it. The native workflow drives generation; the Event Module delivers the public `document.ready` completion event. Applications do not need a separate polling cron to drive ordinary generation.

## Continue parent workflows safely

Use `submitDocumentJobStep` and, when needed, `awaitDocumentJobStep` inside a stored native workflow. Keep the parent workflow's `retentionTime` in seconds at least as long as `continuation_retention_ms / 1000`. For the default seven-day window, use at least `604800` seconds.

Ready resumes the waiting step with file metadata. Failed/cancelled documents fail it. A native engine outage can delay delivery; the pending continuation is retried. Expired continuations are not an outgoing webhook queue. Application notification/webhook steps must provide their own authorization, idempotency and delivery behavior.

## Preserve storage and history

Back up document records and native File objects together. Database updates and external File writes are not one cross-system transaction, so operate the reconciler and monitor failed cleanup after interruptions. Keep sufficient temporary and final-storage capacity during recovery.

The plugin does not define business retention, automatically purge old ready documents or revoke copied storage signatures. Implement those policies in the application/storage integration. Drain or cancel work before removing plugin configuration, retain required records/files and do not use destructive migration rollback as a cleanup shortcut.

## Request limits when sending images

The application's HTTP body parser and any reverse proxy apply their limits before Documents receives a request. Large embedded images can receive an HTTP413 even when the provider's JSON limit is higher. Prefer loading trusted product images in an application server action. If an Admin integration intentionally submits those bytes over HTTP, configure its targeted native request-body limit and retain the Documents/provider byte limits. Do not remove authentication or make the whole application's upload size unbounded.

## Native generation workflow

Jobs and retry cycles run in the native Medusa workflow manta-document-execution, with manta-document-execute and manta-document-finalize steps. The durable Redis engine drives waiting retries; PostgreSQL guards active capacity and fences File publication. Reconciliation repairs dispatch, File cleanup and parent-workflow delivery. The Event Module delivers document.ready after File storage and Ready. Deploy matching API/worker builds with retained application templates.

Waiting retries can overlap an active callback. Native checkpoints do not replace attempt leases, capacity guards or File ownership checks. Queue length and waiting-retry activity require deployment measurements; max_concurrency does not bound queue length. See the [large catalogue recipe](https://docs.mantajs.com/docs/medusa-plugins/documents/recipes/large-catalogue/) for explicit source and renderer budgets.
