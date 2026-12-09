# Integrating Documents

[Online documentation](https://mantajs.com/docs/medusa-plugins/documents/) · [Documentation en français](https://mantajs.com/fr/docs/medusa-plugins/documents/) · [Medusa plugins](https://mantajs.com/docs/medusa-plugins/)

Use [the overview](docs/index.md) and [installation](docs/installation.md) to register `@mantajs/documents`. This package provides asynchronous document generation, built-in rendering providers and a generic Documents Admin page. The consuming application owns templates, datasets and business permissions.

Use the public package entries described in [extensions](docs/extensions.md). New generation uses `submitDocumentJob` or `submitDocumentJobStep`; a persisted parent workflow can compose `awaitDocumentJobStep`. Keep provider and template registrations consistent on the API and worker. Select each request with `provider_id` and `format`.

Validate the current actor's source permissions before invoking the server API. HTTP admission derives `owner_scope`; metadata and tags are descriptive, not authorization rules. Download and URL access use native Medusa authentication and the configured File provider. See [security](docs/security.md).

Use [the HTTP reference](docs/api.md) for request fields, filtering and control actions. Do not invent a synchronous flag, a document-ready event, outgoing webhooks, a Store endpoint or automatic Order/Customer links. Application workflows can perform delivery and business integration after the document is ready.

Keep authored source and examples in TypeScript. Generated `.medusa` output is built by Medusa and is not source to edit. The reference profile and supported boundaries are described in [compatibility](docs/compatibility.md).
