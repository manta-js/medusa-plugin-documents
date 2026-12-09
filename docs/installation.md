# Installation and upgrade

Candidate 0.2.1-sales.0 targets Medusa/framework/Admin SDK/icons 2.23.1, UI 4.3.1, React 19.3.1. Node>=22.22.0 is declared; the executed profile uses Node 24.14.1/npm 11.21.3/PostgreSQL 16.15. See [compatibility](compatibility.md) for the tested deployment profile and limits. This version is not published on npm: install the identified archive and verify its checksum.

Install the distributor's exact archive and verify its checksum. Do not bypass peer dependencies with `--force` or `--legacy-peer-deps`.

```sh
# DOCUMENTS_ARCHIVE is the absolute compatible archive path from the receipt.
npm install --strict-peer-deps "${DOCUMENTS_ARCHIVE:?Set DOCUMENTS_ARCHIVE}"
# Install only the rendering library your application uses:
npm install pdfkit
# For a TypeScript application using PDFKit:
npm install --save-dev @types/pdfkit
# Or @react-pdf/renderer + react; or exceljs for XLSX.
```

## Register native modules

Preserve the application's existing database, HTTP, CORS, File and authentication configuration. Register Documents explicitly once and configure the same providers on server and worker. The plugin registration discovers its HTTP routes, UI, workflows, subscriber and scheduled reconciler; the module registration supplies its options.

```ts
plugins: [{resolve:'@mantajs/documents',options:{}}],
modules: [
  {resolve:'@mantajs/documents/modules/documents',key:'manta_documents',options:{
    providers: applicationDocumentProviders,
    max_concurrency:1,
    max_bytes:512 * 1024 * 1024,
    lease_ms:30000,
    max_duration_ms:900000,
    dispatch_timeout_ms:250,
    cleanup_timeout_ms:5000,
  }},
  {resolve:'@medusajs/medusa/event-bus-redis',key:'event_bus',
    options:{redisUrl:process.env.REDIS_URL}},
  {resolve:'@medusajs/medusa/workflow-engine-redis',key:'workflows',
    options:{redis:{redisUrl:process.env.REDIS_URL}}},
],
```

Configure native Redis-backed Event Bus and Workflow Engine for durable cross-process execution. Run separate Medusa server/worker processes using `projectConfig.workerMode` and shared PostgreSQL/Redis/File storage. In-memory development adapters do not qualify restart durability or production delivery. Do not interpret an async JavaScript function as CPU isolation.

The provider registry is empty by default. Add only configured adapters/custom providers. [Provider setup](extensions.md) explains app-owned templates, optional rendering libraries and streamed sources. Documents itself has no required PDF/Excel dependency and no dependency on Manta Core.

```sh
npx medusa db:migrate
npm run build
# Start the server and worker with the application's normal process manager.
```

## File storage

Use native File storage with upload/download stream support. `access:'public'` needs no signed URL, S3 account, or verification flag. The engine returns a File key and serves an authorized download route; it does not impose a storage provider.

For private documents, verify your File provider really stores outside public/static roots and denies anonymous access. Then set `private_storage_verified:true`. This records an operator-verified boundary; it does not privatize a directory. Default private requests are refused until this configuration exists. Protect application-specific documents again through source-specific authorization before each download.

Use a trusted temporary root and a consistent service account for workers. Attempt directories require private POSIX ownership/permissions; pre-existing writable/shared roots and symlink substitutions are refused. The current production profile is Linux; Windows ACL compatibility is not qualified. Set disk quotas, temporary-directory capacity and container/process RSS limits appropriate to the qualified workload. V8 heap limits do not cover all image/native memory. Share storage between worker and HTTP processes; do not place final objects in an unshared worker-local directory.

## Upgrade from 0.1

Back up database and File storage together. Deploy additive job migrations; existing template/generated-file rows are retained. Register application-owned templates/providers before enabling new generation callers. Replace stored-template creation and synchronous generation with `submitDocumentJob` and follow queued/ready states. The old template API returns 410. The legacy library view and direct authorized legacy downloads remain available.

Do not silently convert a0.1 failed/generating record into a0.2 job; resubmit an authorized request using a new idempotency key and frozen source. Preserve old records and File keys for audit/download. A change to template code/data revision should use a different idempotency key. Test upgrade on a synthetic populated backup before production.

Stop admission, drain/cancel workers and retain/export files before uninstalling. Removing plugin configuration is not deleting data. Do not use destructive down migrations as an uninstall shortcut.

## Permissions

Native merchant auth is required. Fine-grained native RBAC is optional and depends on its availability/licensing in the host. Without it, all authenticated merchants have the global library access provided by native Medusa. When RBAC is installed, the existing idempotent policy setup creates `manta_document` read/create policies without granting roles. Assign roles explicitly. A company-scoped policy cannot access the global document collection. Keep source-specific customer routes separate; see [security](security.md).

No native Medusa file patch or postinstall rewrite is required. The exact local archive supports qualification only; public distribution is exclusively npm after a separate publication mandate and registry verification. Prior 0.2.0 acceptance is historical, not a new pass for 0.2.1-sales.0.
