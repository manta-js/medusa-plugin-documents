# Data and lifecycle

`DocumentJob` stores a small provider request, owner/source binding, idempotency fingerprint, status, attempt fencing token, progress/checkpoint, lease/heartbeat, workflow identifiers and final File key/checksum/byte count. Internal upload/workspace references support crash cleanup. Inputs/checkpoints are JSON metadata; large product datasets and image bytes belong in a host-owned immutable source or manifest.

PostgreSQL transactions and a unique active owner/idempotency constraint protect concurrent admission. Capacity is enforced by a database advisory lock across worker processes. Attempt tokens and database-clock leases prevent stale workers from publishing a ready result. Generation writes an attempt-specific temporary artifact. File upload is streamed; checksum and size are computed while writing. The ready transition stores the File key atomically after completion and a final fence/cancellation check.

A durable native workflow waits for the event-bus worker. The reconciler repairs admission/dispatch gaps, expired leases and unacknowledged terminal executions. Replayed deliveries do not create a second active attempt. Failure/cancellation retains bounded diagnostics/checkpoints and removes owned incomplete outputs where storage permits. An external File provider can crash between allocating a key and returning it; no cross-system exactly-once transaction is claimed. Operate storage lifecycle/orphan monitoring accordingly.

Legacy `DocumentTemplate` and `GeneratedDocument` tables are retained for non-destructive upgrades. They no longer define the new engine contract. Back up database and File storage together. Uninstalling code is not deleting documents. Never use migration down as an automatic production cleanup operation.
