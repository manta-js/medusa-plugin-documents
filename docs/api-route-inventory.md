# HTTP route inventory

The plugin exports 9 route files with 11 method/path combinations. All routes use native merchant authentication. Additional RBAC policies apply when native RBAC is installed. See [the HTTP reference](/docs/medusa-plugins/documents/api/) for complete fields, filtering and errors.

## Introduction

| Method | Path | Purpose | Native policy |
| --- | --- | --- | --- |
| `POST` | `/admin/manta/documents` | Admit a generation. | `manta_document:create` |
| `GET` | `/admin/manta/documents` | List/filter jobs, or request the separate legacy list. | `manta_document:read` |
| `GET` | `/admin/manta/documents/:id` | Safe document metadata. | `manta_document:read` |
| `POST` | `/admin/manta/documents/:id/cancel` | Request cancellation. | `manta_document:create` |
| `POST` | `/admin/manta/documents/:id/retry` | Retry a failed/cancelled job. | `manta_document:create` |
| `GET` | `/admin/manta/documents/:id/download` | Authorized ready-file stream. | `manta_document:read` |
| `GET` | `/admin/manta/documents/:id/url` | Native public or private-provider URL. | `manta_document:read` |
| `GET` | `/admin/manta/documents/tags` | Registered tag IDs and labels. | `manta_document:read` |
| `GET` | `/admin/manta/documents/templates` | Safe registered-template catalogue. | `manta_document_template:read` |
| `POST` | `/admin/manta/documents/templates/preview` | Admit a private example/layout generation. | `manta_document:create` |
| `POST` | `/admin/manta/documents/templates` | Legacy creation compatibility response, `410`. | `manta_document_template:create` |
| `GET` | `/admin/manta/documents/settings` | Read native Admin completion-toast configuration. | `manta_document:read` |

Read/create policies for this global library must be unscoped. The plugin does not add Store/customer, Order or Customer entity routes. The visible Admin route is `/app/documents`.

Middleware also protects native generic workflow run/completion endpoints against direct HTTP mutation of Documents' internal work. Those native endpoints are not an alternative submission API.
