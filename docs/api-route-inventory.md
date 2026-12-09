# HTTP route inventory

This inventory reconciles route files shipped by this package with the HTTP reference. Export counts include aliases; they do not prove middleware execution, schema coverage, archive installation or HTTP success. Authentication, bodies, errors and native guards remain in [API](api.md).

| Methods | Path | Delegation |
| --- | --- | --- |
| POST | `/admin/manta/documents/:id/cancel` | `cancel as POST` |
| POST | `/admin/manta/documents/:id/retry` | `retry as POST` |
| GET | `/admin/manta/documents/:id/download` | `export { download as GET } from "../../../../../../lib/admin";` |
| GET | `/admin/manta/documents/:id` | `export { document as GET } from "../../../../../lib/admin";` |
| GET, POST | `/admin/manta/documents` | `export { documents as GET, documents as POST } from "../../../../lib/admin";` |
| GET, POST | `/admin/manta/documents/templates` | `export { templates as GET, templates as POST } from "../../../../../lib/admin";` |

Total: 6 route files; 8 method/path exports. Middleware added to native routes is outside these counts.
