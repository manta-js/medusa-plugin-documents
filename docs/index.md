> Local unpublished candidate: `@mantajs/documents@0.2.1-sales.0`; Medusa/framework/Admin SDK 2.23.1, UI 4.3.1, React/React DOM 19.3.1 and React Router 7.18.5. The distribution receipt identifies the exact archives and executed qualification. Historical receipts do not qualify this candidate.

# Documents0.2

Documents is a generic asynchronous generation engine for Medusa. A trusted provider receives small JSON input, generates a file/stream, and the engine handles durable work, progress, storage and lifecycle. The consuming application owns templates, rendering libraries and datasets. No business template collection is included.

1. [Install and migrate](installation.md).
2. [Data and lifecycle](data.md).
3. [HTTP and server API](api.md).
4. [Providers, templates and libraries](extensions.md).
5. [Integration use cases](use-cases.md).
6. [Authorization and trust](security.md).
7. [Operations, recovery and resource limits](operations.md).
8. [Executed compatibility and qualification](compatibility.md).
9. [Release and archive receipt](release.md).

Documents is independent of Manta Core, emails and S3. It integrates with native Medusa File, Redis Event Bus and Redis Workflow Engine. An app can use a button, backend workflow or subscriber to admit the same job. Ready files can later be attached to notifications by app code, but email delivery is not part of generation.

Previous 0.1 receipts do not prove asynchronous recovery or large illustrated catalogues. Adopt only the executed scope described in [compatibility](compatibility.md), matched to the final exact-archive distribution receipt.

## Optional deferred authorization

Documents stays independent of Company and Sales Representative modules. A consuming module may register a policy on the Documents service with `registerJobAuthorizer(id, async (job, container, stage) => { ... })`. Registration installs its callback synchronously and returns a fulfilled `Promise<void>`; invalid or duplicate registrations throw synchronously during bootstrap. Policies run at admission, before provider execution, during lease heartbeats, before upload and ready publication, and before retry. A rejection fails the attempt with `AUTHORIZATION_DENIED` and prevents publishing a file; it is not automatically retried as an authorization workaround.

The durable `requested_by` contains only the initiating `{actor_type, actor_id}`. Generic HTTP derives it from native authentication and rejects a client-provided value. Other HTTP adapters set `setDocumentRequester(req.scope, req.auth_context)` before submission; trusted server facades may explicitly supply a system requester. A worker's own identity never replaces the initiator. Context identity takes precedence over a raw request identity.

The first initiator remains attached to an idempotent job. It is not part of the content fingerprint and is never rewritten by a different caller. Company integrations that need independent requests per authorized caller must include that caller in their own idempotency-key derivation. A retry preserves the initiating identity and rechecks its current rights. Existing jobs without an initiating identity remain nullable for upgrade; an installed Company policy may refuse their execution when it cannot establish a trusted requester.

Policies must check current authority, not a historical sales-attribution snapshot. Authenticated polling and download must enforce the current resource scope independently, including for files generated before revocation. No requester metadata is exposed by the public document metadata projection. Private storage remains a prerequisite for private business documents.
