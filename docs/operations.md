# Operations and recovery

Run dedicated native Medusa server/worker processes against shared PostgreSQL, durable Redis Workflow Engine/Event Bus and shared File storage. Configure identical provider registrations and rendering dependencies. A process-local event bus or in-memory workflow engine does not provide the qualified durability boundary.

## Capacity and resources

`max_concurrency` bounds active leases across workers through PostgreSQL. It is not an HTTP queue-length limit or a container RAM reservation. Use conservative capacity for image-heavy XLSX/React PDF rendering. `max_bytes` caps final upload bytes; a provider can need temporary disk before upload, so impose filesystem quotas and monitor temporary storage. `lease_ms` controls stale-attempt recovery, not total document duration. Separate V8 heap limits from total process-tree RSS. Run each worker in a process group/container whose shutdown terminates renderer descendants as well; a parent-only SIGKILL is not a complete process-tree shutdown.

Configure job deadlines and application/container watchdogs. Heartbeat RPCs are bounded to a fraction of the lease: a renewal that stops answering aborts cooperative/isolated rendering before the lease can be reclaimed. Providers must observe cancellation; process-isolated adapters can be forcibly terminated, whereas arbitrary synchronous in-process application code can block its Node worker. Do not run unrelated critical work in the same constrained rendering process.

## Recovery

The job row is persisted before dispatch. Completing an attempt immediately wakes a bounded batch of queued jobs; the minute reconciler is a repair mechanism, not the normal queue scheduler. The scheduled reconciler retries queued dispatch, expires stale attempts and acknowledges completed durable workflows. A worker crash may require waiting for both lease expiration and reconciliation schedule. Checkpointing records provider state; it does not resume an arbitrary renderer automatically. Use immutable data revisions and design providers for safe rebuild/replay.

Cancellation prevents final publication through the attempt fence. A retry is only allowed for failed/cancelled jobs and creates a new attempt. A previously ready artifact remains bound to its original request; changed data/template requires a new idempotency key. Monitor stuck statuses, expired leases, repeated errors, orphan upload keys and temporary-workspace cleanup failures.

External storage allocation cannot participate in the PostgreSQL transaction. Cleanup locks/rechecks the job before deleting any known upload, so a lost or still-in-flight ready-commit response cannot authorize deletion of a canonical File. Failed ownership lookups retain the object and cleanup reference. Cleanup deletes only the attempt's own known object/workspace. File providers must allocate distinct attempt object keys, honor stream failure/closure, and use finite backend timeouts. A remote upload/allocation/finalization can outlive a failed request or worker; a generic engine cannot promise cross-system exactly-once cleanup. A provider may crash before returning an allocated key; configure provider-specific orphan lifecycle and alerts. Do not delete objects based on filename prefixes without checking ownership.

## Monitoring and diagnostics

Track queued/running/uploading counts, admission latency, job duration, process-tree RSS, temp/final disk usage, upload throughput, retries, cancellations, error codes and cleanup failures. Protect logs and renderer diagnostics. Do not put credentials, document bytes or original images in job inputs/checkpoints.

Back up database and File storage together. Exercise worker termination, Redis restart, upload failure, concurrent duplicate admission and private-source revocation using the exact deployed archive. Re-run the resource profile when libraries, image sizes, templates, concurrency or deployment limits change.

See [compatibility](compatibility.md) for measured experiments and outstanding qualification; no universal production capacity is promised.
