# Document data and states

A generation request produces one durable job. When rendering and File upload succeed, that job references one ready file. Templates and source datasets belong to the application, not to the document catalogue.

## Choose the request identity

A business template declares its engine, output format, version, tags and native layout. Submit it with `template` and `data` from trusted server code. Several PDF engines can coexist alongside Excel. React PDF, PDFme, PDFMake and Excel layouts keep their own authoring models.

The saved job retains a serializable engine/template reference and data. Its `provider_id`, `format` and `input` fields also support the lower-level provider admission contract; application buttons can use the template-first API.

Give every intended document a stable `idempotency_key`. Trusted server callers also assign `owner_scope`; HTTP derives it from the merchant actor. Together they identify an admission. An identical canonical request returns the same job. A changed request with the same owner/key conflicts. Use a new key when data, template revision or intended output changes.

Freeze the source revision and keep referenced template versions immutable. Retry preserves the saved request; it cannot preserve application code that was overwritten under the same template version.

`data` is a JSON object with strings, finite numbers, booleans, null, arrays and nested objects. Convert dates to strings and binary assets to supported string encodings before submission. Validate the application DTO before sending it.

## Requester and generation origin

![The native Documents table identifies the user, workflow or system requesting each generation.](images/document-requesters.png)

PDF and Excel documents retain their requester and request date. These examples show a user, an order workflow and an inventory scheduler.

Provenance describes the current generation request. It is separate from application metadata and from document permissions. The Admin displays the requester and request date; Created remains the original job creation date.

| Field | Type | Meaning |
| --- | --- | --- |
| `requested_by` | `DocumentRequester \| null` | Typed user, workflow or system origin. Historic rows without known provenance remain null. |
| User | `{ type: "user", id: string, name: string \| null }` | Authenticated Medusa user ID and recorded display name. |
| Workflow | `{ type: "workflow", name: string }` | Parent workflow name, inferred by the native submit step unless an explicit requester was passed. |
| System | `{ type: "system", name?: string }` | Default for trusted server calls without an explicit requester. API-key calls are system requests. |
| `requested_at` | `ISO timestamp \| null` | Server-assigned current request date. Updated on accepted retry; unchanged on idempotent replay. |

The native Admin HTTP endpoints derive user identity themselves and reject client-supplied requester fields. In a custom authenticated route, call `await documentRequester(req)` and pass the result to your template request.

A different user retrying a failed or cancelled generation becomes the current requester. The previous user does not receive completion of that new attempt. System and automatic workflow requests do not produce user toasts.

## Follow the status

| State | Meaning | Next action |
| --- | --- | --- |
| `queued` | Admitted and waiting for worker capacity. | Follow the job or request cancellation. |
| `running` | The provider is generating the artifact. | Read optional progress; cancellation is cooperative. |
| `uploading` | The completed artifact is being stored through File. | Wait for Ready before using the file reference. |
| `ready` | The upload completed and file metadata is saved. | Preview, download or request its native URL. |
| `failed` | The attempt could not complete. | Inspect the sanitized error and correct the cause before retrying. |
| `cancelled` | The generation was cancelled. | Retry when appropriate. |

A retry uses the same job ID and saved input, tags and metadata, with a new attempt. Ready is terminal for that request; generate a new document with a new key to change it. Cancellation of an already terminal document leaves it unchanged.

Progress is optional. `completed`, optional `total`, and optional `phase` describe provider-defined work such as rows or rendering units. They do not mean a count of generated files. The Admin shows a percentage only when a running provider supplies a valid total.

## Classify with tags

Declare default tags with `tags: [{ id, label }]` in each template. Shared application tags can also use `defineDocumentTags`. `DocumentTagId<typeof definitions>` and `DocumentJobRequest<Tag>` preserve those IDs in TypeScript. A registry accepts up to 100 definitions. IDs are lowercase slugs beginning with a letter, at most 64 characters; labels are nonempty and at most 100 characters. Requests may select up to 20 registered IDs. IDs are normalized to a sorted unique list before idempotency checks.

The Admin displays registered labels and filters by one exact tag. Retired labels do not erase saved IDs. A tag describes a document; it does not grant access or attach a Medusa business entity.

| Tag field | Type | Presence | Purpose |
| --- | --- | --- | --- |
| `id` | `string` | Required | Stable registered ID, lowercase letters and digits separated by hyphens, at most 64 characters. |
| `label` | `string` | Required | Display label, at most 100 characters. |

## Store application metadata

`metadata` is an independent JSON object for application references and descriptive fields. It supports nested JSON arrays/objects within 64 KiB and the request depth bounds. Omitted, `null` and empty metadata are equivalent. Nonempty metadata participates in the request identity and is retained at retry.

`source_ref` and `source_revision` are optional descriptive source fields. None of these fields creates a foreign key or performs a business lookup. Add native links or an authorized entity-specific query in the consuming application when it needs a relationship. Generic metadata is returned in authorized Admin responses, so keep secrets in the application rather than in document metadata.

## Use the file reference

Ready metadata includes the native File reference `file_id`, MIME type, byte size and SHA-256 checksum. `file_id` is the value accepted by native File methods, not a local path or a permanently signed URL. Documents stores a native public URL for public output when the File provider supplies one. It does not persist private signatures.

`access` is chosen before upload and defaults to private. The File provider implements storage visibility and URL behavior. The Admin download route remains authenticated even when an external public storage URL is available.

Old generated-document and template records remain for non-destructive upgrades and authorized historical downloads. Back up the job database and File storage together. Removing plugin configuration does not remove stored documents.
