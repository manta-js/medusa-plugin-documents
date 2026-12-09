# Submit, follow and use a document

All paths below start with `/admin/manta/documents`. They require a native Admin user session, bearer token or secret API key. Fine-grained access uses native Medusa RBAC when installed. [Security](security.md) describes the global library boundary.

## Submit a business template from server code

An application button calls an authorized server action. That action imports its business template and supplies data:

```ts
import { submitDocumentJob, documentJobRequest } from "@mantajs/documents"
import { invoice } from "./documents/invoice"

// After authorizing the actor and reading the source data:
const document = await submitDocumentJob(container, {
  template: invoice,
  data: {
    reference: "NS-1042", customerName: "Emma Reed", currency: "EUR",
    items: [
      { name: "Jacket", quantity: 2, unitPrice: 149 },
      { name: "Backpack", quantity: 1, unitPrice: 79 },
    ],
  },
  owner_scope: "merchant:authorized-actor",
  idempotency_key: "invoice:NS-1042:1",
  filename: "Invoice NS-1042.pdf",
  access: "private",
  source_ref: "order_123",
  source_revision: "1",
  metadata: { order_id: "order_123" },
})
```

The template declaration supplies engine, format, version and default tags. `filename` defaults to its ID plus the format extension. `access` defaults to private. Optional `tags` overrides the template defaults with allowed tag IDs. Business metadata and source references have the same limits as the HTTP contract below. The server caller supplies a trusted `owner_scope` and authorizes source access before submission.

For a persisted workflow, call `documentJobRequest(invoice, { data, owner_scope, idempotency_key, ... })` in trusted server code and pass that serializable request to the workflow. The existing submission and await steps below then handle it. Keep executable template declarations outside persisted workflow input.

## Submit through the provider HTTP contract

`POST /admin/manta/documents` returns `202` with `{ document }` after admission. Rendering happens in the worker. A successful admission can later become a failed document, so follow its status.

This lower-level compatibility example assumes the application has registered the `react-pdf` provider, the `summary` template revision `1`, and the `export` tag:

```json
{
  "provider_id": "react-pdf",
  "format": "pdf",
  "filename": "summary.pdf",
  "input": {
    "templateRef": "summary",
    "templateVersion": "1",
    "data": { "title": "Monthly summary" }
  },
  "idempotency_key": "summary:2027-01:v1",
  "source_ref": "export:2027-01",
  "source_revision": "1",
  "access": "private",
  "tags": ["export"],
  "metadata": { "external_reference": "export_123" }
}
```

| Field | Contract |
| --- | --- |
| `provider_id` | Required registered provider ID, up to 200 characters. |
| `format` | Required configured format, lowercase letters/digits with `_` or `-`, up to 32 characters. |
| `filename` | Required basename, 1 to 240 characters, with an extension matching `format`. No path separators or control characters. |
| `input` | Required provider-owned JSON object, at most 1 MiB of serialized JSON and 24 levels deep. Its template/data schema belongs to that provider. |
| `idempotency_key` | Required stable key, up to 200 characters. Use letters, digits, `.`, `_`, `:`, or `-`, beginning with a letter or digit. |
| `source_ref` | Optional application reference, up to 500 characters. It does not create a business relation. |
| `source_revision` | Optional frozen source revision, up to 200 characters. |
| `access` | `private` by default, or `public`. Private admission requires verified private File storage. |
| `tags` | Optional array of at most 20 registered IDs. IDs are trimmed, deduplicated and sorted. |
| `metadata` | Optional application-owned JSON object, at most 64 KiB. Omitted, `null` and `{}` mean an empty object. |

Do not supply `owner_scope` over HTTP. The server derives it from the authenticated actor. Unknown top-level admission fields are rejected. Provider-specific validation occurs in the worker; an unknown template reference can therefore produce `202` followed by `failed`.

The same owner/key and canonical request return the existing job. Reusing the key with changed input, metadata, tags or other request fields conflicts. Use a new key for a new document revision. Keep referenced template versions and source data immutable when retries must reproduce a document.

## List and inspect

`GET /admin/manta/documents` returns `{ documents, count, limit, offset }`.

| Query | Meaning |
| --- | --- |
| `limit` | 1 to 100, default 25. |
| `offset` | 0 to 100000, default 0. |
| `q` | Case-insensitive search, up to 200 characters, across filename, source reference and job ID, plus provider ID for current jobs. |
| `status` | `queued`, `running`, `uploading`, `ready`, `failed`, or `cancelled`. |
| `format` | Exact format such as `pdf`, `xlsx` or `csv`. |
| `access` | `public` or `private`. |
| `tag` | One exact saved tag ID. Filtering happens before pagination and count. |
| `legacy=true` | Read older generated-document records separately. It cannot be combined with `access` or `tag`; legacy status also accepts `generating`. |

`GET /admin/manta/documents/:id` returns `{ document }`. The safe fields are `id`, `status`, `provider_id`, `access`, `format`, `filename`, `source_ref`, `source_revision`, `tags`, `metadata`, `progress`, `error_code`, `error_message`, `attempt_count`, `cancel_requested`, `byte_size`, `checksum`, `created_at` and `updated_at`. Ready files additionally expose `file_id` and `mime_type`. Some fields can be absent or null, especially for legacy records.

Input, checkpoints, owner scope, idempotency keys and internal paths are omitted. `progress` uses provider-defined units, not a document count. Read `status` before attempting a download.

## Cancel, retry, download and share

| Action | Result |
| --- | --- |
| `POST /:id/cancel` | `202 { document }`. Queued work can become cancelled immediately; running work receives a cancellation request. Terminal documents remain unchanged. No body is required. |
| `POST /:id/retry` | `202 { document }`. Only failed or cancelled jobs can retry. The saved job, input, tags and metadata are retained. The body is not used; retry always uses the saved request. |
| `GET /:id/download` | Streams a ready file through native File with an attachment filename and `private, no-store` caching. An unfinished file returns a conflict. |
| `GET /:id/url` | Returns `{ url, access, expires_at }` for a ready current job. Public jobs use their saved native public URL. Private jobs call `File.retrieveFile(file_id)` and use the provider's returned URL. |
| `GET /tags` | Returns `{ tags: [{ id, label }] }` from the application's registered definitions. |

The File provider controls signing and lifetime. `expires_at` is an ISO timestamp when Documents can read the native URL's expiry, otherwise null. This endpoint accepts no requested expiry duration. A missing usable URL returns a conflict; authorized Download can still work. Temporary signatures are not persisted as permanent document references. Legacy files retain Download, but do not use the current-job URL endpoint.

## Submit from trusted server code

```ts
import { submitDocumentJob, type DocumentJobRequest } from '@mantajs/documents'
import type { MedusaContainer } from '@medusajs/framework/types'

export async function requestSummary(
  container: MedusaContainer,
  request: DocumentJobRequest,
) {
  // The caller has already authorized the source and assigned owner_scope.
  return submitDocumentJob(container, request)
}
```

The lower-level `DocumentJobRequest` has the same fields as HTTP admission plus required `owner_scope`. Template-first calls are normalized to that serializable request. This scope is an idempotency namespace, not a customer-access policy. The backend API is privileged: do not forward untrusted request bodies to it unchanged.

## Continue a persisted workflow after Ready

```ts
import { createWorkflow, WorkflowResponse } from '@medusajs/framework/workflows-sdk'
import type { DocumentJobRequest } from '@mantajs/documents'
import { submitDocumentJobStep, awaitDocumentJobStep } from '@mantajs/documents/workflows'

export const createSummaryWorkflow = createWorkflow(
  { name: 'application-create-summary', store: true, retentionTime: 604800 },
  (input: { request: DocumentJobRequest }) => {
    const job = submitDocumentJobStep({ request: input.request })
    const ready = awaitDocumentJobStep({ job_id: job.id })
    return new WorkflowResponse(ready)
  },
)
```

`awaitDocumentJobStep` suspends the native workflow and resumes it with `job_id`, `status: 'ready'`, `file_id`, `checksum`, `mime_type` and `byte_size`. A failed or cancelled document fails the waiting parent step. Place an application-owned notification, webhook or attachment step after it. There is no public document-ready event or outgoing webhook service.

For fire and forget, submit the job without adding the await step. There is no `forceSync` mode. HTTP response timing belongs to the calling route. Set parent workflow retention long enough for the configured continuation window; see [operations](operations.md).

## Template catalogue compatibility API

The Admin displays documents, without a template menu. Applications can still use the provider catalogue API:

- `GET /templates`: `{ templates, count, limit, offset }`. Optional `q`, `provider_id`, `format`, `limit` (default 25, maximum 200) and `offset` filters. It lists registered references and safe optional descriptors.
- `POST /templates/preview`: fields `provider_id`, `template_ref`, optional `template_version`, `format`, optional `mode` (`example` by default or `structure`) and optional `idempotency_key`. Returns `202 { document }`. Only server-configured example/layout inputs are used. Missing example/layout support returns a conflict.
- `POST /templates`: returns `410`. Declare business templates in application code instead of creating stored legacy definitions.

## Handle errors

Use native HTTP error status and message for request failures: `400` for invalid fields/configuration, `401` for missing merchant authentication, `403` for denied permissions, `404` for a missing record/revision, `409` for conflicts or a file not ready, and `410` for legacy template creation.

Rendering failures are document states rather than a replacement admission response. Inspect `error_code` and `error_message` on the job. Messages are sanitized; detailed renderer diagnostics belong in protected operator logs. Correct input/template mistakes by submitting a new request. Retry repeats the saved request.
