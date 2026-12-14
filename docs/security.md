# Authorize document access

The server submission API is privileged. Before calling it, authorize the current actor against the application's source object, select an allowed business template and assign a trusted `owner_scope`. Repeat source authorization in any customer-facing listing or download route. An opaque job ID, File key, tag or metadata field is not a permission.

## Protect the source before submission

HTTP admission rejects a client-supplied `owner_scope` and derives it from native merchant authentication. The generic library is global: without optional native RBAC, authenticated Admin merchants share it. The plugin does not implement business membership, customer ownership or Company-specific access rules.

## Use native Admin guards

Documents accepts native Admin user sessions, bearer tokens and secret API keys. Customers and anonymous actors cannot use its Admin endpoints. When native RBAC is installed, list/read/download/URL routes require `manta_document:read`, while admission/retry/cancel require `manta_document:create`.

Template catalogue reads require `manta_document_template:read`. Example/layout admission requires document creation permission. The compatibility template-create route requires template creation permission and returns `410`. Global library access requires an unscoped native RBAC context; a Company-scoped permission does not authorize this collection. Installing the plugin does not grant roles.

Use the dedicated submission API or an authorized application workflow. Generic native HTTP execution/completion of the plugin's internal workflows is blocked. Do not expose a server workflow accepting arbitrary source scope and template paths to an untrusted caller.

## Verify File storage visibility

Choose `access` before generating. `private` is the default and requires `private_storage_verified: true`. Set that option only after verifying that the configured native File provider stores private objects outside public/static access and denies anonymous retrieval. The flag records an operator decision; it does not change a bucket policy or secure a public directory.

Public output is deliberately shareable through the File provider's public URL. Both public and private documents still use the authenticated Admin Download route when accessed through Documents.

Set `private_download_links: false` when the File provider cannot issue a usable private download link. Private and historic unspecified-visibility URL requests then return `409` before File URL retrieval; authenticated Download and permanent public URLs remain available. Native Medusa Local File with a private directory outside public/static access needs this setting: its returned private URL does not serve that file.

When private links are enabled (the compatibility default), Documents calls native `File.retrieveFile(file_id)` and returns its usable HTTP(S) URL. The File provider controls signing and validity. A signed URL delegates access to whoever holds it until its own storage rules expire or revoke it. Revoking an application membership does not automatically invalidate an already-issued storage signature. Use an authorized streaming facade when every request must recheck business permissions.

There is no generic Store/customer route in the plugin. Build one in the application when needed and authorize the actual source before calling File or returning a URL.

## Keep templates and inputs within their trust boundary

Providers and templates are trusted server code. Register module paths, fonts, data resolvers and allowed templates in application configuration. Never let raw HTTP fields select executable modules or arbitrary local files. Input is bounded JSON; provider-specific validation remains that provider's responsibility.

React PDF and the isolated advanced XLSX adapter use child processes for cancellation and heap limits. They retain the application's operating-system permissions. In-process providers can block Node or ignore cancellation. Process isolation is not a sandbox for untrusted code, and a V8 heap limit is not a complete process-tree memory limit.

The Admin preview reuses the authorized file stream. Spreadsheet text is escaped and formulas are not executed; only saved results are displayed. Supported images and preview sizes are bounded. This is a document viewer, not a general hostile-file sandbox.

## Separate descriptive data from secrets

Authorized metadata responses expose saved tags and application `metadata`. They omit provider input, checkpoints and internal paths. Do not store credentials or customer secrets in metadata intended for the global Admin library. Renderers can still write diagnostics to server logs; protect those logs and their retention.

Documents does not add storage encryption, manage encryption keys or turn `private` into encryption. Configure encryption and retention in the native storage integration when required. Audit the host application's installed dependency graph; dependency overrides in a library repository do not automatically apply to its consumers.
