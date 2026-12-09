# API and workflow usage

All generic HTTP routes require native merchant authentication by session, bearer or secret API key. When native Medusa RBAC is installed, the global Documents policy is required as well. Without that optional module, native authorization is a no-op and authenticated merchants share the global library. Customer access must use a source-specific authorized facade. A company-scoped permission does not grant access to this global collection.

## Admit a generation

`POST /admin/manta/documents` returns **202** with `{document}`. This admits a job; it does not wait for rendering.

```json
{"provider_id":"pdfkit","format":"pdf","filename":"report.pdf","input":{"templateRef":"report","data":{"source_ref":"export-123"}},"idempotency_key":"report-export-123-v1","access":"public"}
```

The server derives `owner_scope`; supplying it is rejected. `input` is provider-owned JSON, limited to 1 MiB and depth 24. Use source/manifest references for large datasets and images. Filenames are basenames and must match the requested extension. Provider/format must be configured. Omitted `access` means private and requires verified private File storage. Public output is supported without S3 or signed URLs.

Identical owner/idempotency key and identical request return the existing job; changed input conflicts. Application source revisions must be frozen and included in requests/idempotency strategy. Admission can succeed during a broker outage: the durable database row is reconciled for dispatch.

## Follow and control

| Route | Result |
| --- | --- |
| `GET /admin/manta/documents?limit=25&offset=0` | Jobs and count; limit1–100 |
| `GET /admin/manta/documents/:id` | Sanitized metadata and progress |
| `POST /admin/manta/documents/:id/cancel` |202, cancellation requested/current terminal state |
| `POST /admin/manta/documents/:id/retry` |202, only failed/cancelled jobs are eligible |
| `GET /admin/manta/documents/:id/download` | Authorized stream, only when ready |
| `GET /admin/manta/documents?legacy=true` | Separate paginated0.1 generated files |

States: `queued → running → uploading → ready`; terminal alternatives are `failed` and `cancelled`. A retry starts a new fenced attempt. Status responses omit provider input, checkpoints and internal filesystem/workflow paths. Stable `error_code` identifies failure without exposing raw renderer diagnostics. Log access remains an operator responsibility.

The Admin Documents page uses these routes, polls active jobs and provides cancel/retry/download controls. Download responses use private/no-store caching even for a public storage object. The storage object's own visibility follows File provider configuration.

## Backend workflow, subscriber or button

```ts
import {submitDocumentJob} from '@mantajs/documents';
const job = await submitDocumentJob(container, {
  provider_id:'pdfkit',format:'pdf',filename:'report.pdf',
  input:{templateRef:'report',data:{source_ref:'export-123'}},
  owner_scope:'merchant:server-authorized-actor',
  source_ref:'export:123',source_revision:'1',
  idempotency_key:'report-export-123-v1',access:'public',
});
```

This is a privileged server API: callers establish source permissions and scope. Do not expose arbitrary backend inputs through Medusa's generic workflow execution endpoint. Documents blocks HTTP execution/completion of its internal workflows. Register the plugin's workflow, subscriber and reconciler in the host as described in installation.

## File references and links

A ready job contains `file_id`: the native File provider's storage key. It is not a server filesystem path or a permanently signed URL. The generic download route streams this object after authorization. A consuming application can use that key with its configured File/access integration to create an optional public or expiring URL. The engine does not store a short-lived signature as a permanent document reference and does not expose internal local paths.

## 0.1 migration

Stored-template HTTP creation now returns 410; templates are application registrations. Old records/files remain stored and downloadable with existing authorization.0.1 synchronous generation exports are deprecated compatibility utilities; new code must use `submitDocumentJob`. The empty legacy registry does not auto-load old renderers. See installation for migration and removal.
