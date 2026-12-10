# Integrating Documents

[Documentation](https://mantajs.com/docs/medusa-plugins/documents/) · [Medusa plugins](https://mantajs.com/docs/medusa-plugins/)

Use [the overview](docs/index.md) and [installation](docs/installation.md) to register `@mantajs/documents`. This package provides asynchronous document generation, built-in React PDF, PDFMake, PDFme and Excel engines and a generic Documents Admin page. The consuming application owns templates, datasets and business permissions.

Use the public package entries described in [extensions](docs/extensions.md). Declare business templates with `defineDocumentTemplate` under `src/documents/`. Each declares its engine, format, version, tags and native layout. New server actions use `submitDocumentJob(container, { template, data, owner_scope, idempotency_key, ... })`. Use `documentJobRequest` to prepare a serializable request for `submitDocumentJobStep({ request })`; a persisted parent workflow can compose `awaitDocumentJobStep`. Deploy matching application code and retained template versions on API and worker. Built-in engines need no provider list in `medusa-config.ts`. The lower-level `provider_id` contract remains available for advanced and existing integrations.

Validate the current actor's source permissions before invoking the server API. HTTP admission derives `owner_scope`; metadata and tags are descriptive, not authorization rules. Download and URL access use native Medusa authentication and the configured File provider. See [security](docs/security.md).

Use [the HTTP reference](docs/api.md) for request fields, filtering and control actions. Do not invent a synchronous flag, outgoing webhooks, a Store endpoint or automatic Order/Customer links. Application workflows can perform delivery and business integration after the document is ready.

Keep authored source and examples in TypeScript. Generated `.medusa` output is built by Medusa and is not source to edit. The reference profile and supported boundaries are described in [compatibility](docs/compatibility.md).

Use the Manta site menu for language selection. Do not add language-switch links inside documentation content.

Listen to `DOCUMENT_READY_EVENT` (`document.ready`) for server-side completion after File storage and committed Ready. Its `DocumentReadyEventData` contains `job_id` and `file_id`. Delivery is at least once; application subscribers deduplicate effects by job_id. UI loaders follow job status; Medusa subscribers run on the server; the application chooses how notifications appear in its interface. See the worked workflow, loader and notification recipes.
