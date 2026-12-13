# Changelog

## 0.6.3 — local candidate

- Add `private_download_links` (boolean, default `true`) so installations without private URL support can disable private/legacy URL requests while retaining authenticated Download and permanent public links.
- Expose the private link capability to Admin; hide private Copy actions until that capability is explicitly available. Native opaque/signed provider URLs remain unchanged when enabled.

- Target exactly Medusa 2.23.1 and Medusa UI 4.3.1 in the development and peer dependency profiles. Other Medusa/UI versions require separate qualification.
- Preserve the document APIs, rendering engines, patched bundled ExcelJS dependency closure and third-party notices.
- This candidate is not published. Strict npm resolution, product checks and native application qualification are required before promotion.

## 0.6.2

- Ship the patched ExcelJS runtime dependency closure in the npm archive through standard `bundleDependencies`; GitHub remains the source-code distribution.
- Expose `@mantajs/documents/providers/excel/workbook` for custom isolated XLSX adapters to resolve the package-owned workbook runtime.
- Keep rendering engines, native template contracts and asynchronous document APIs unchanged.
- Check bundled dependency inventories and audit a fresh installation of the exact archive before publishing.
- Include the upstream third-party license notices required by the bundled runtime.

## 0.6.1

- Fail closed when the optional Linux XLSX RSS guard cannot sample a live renderer; terminate and reap the renderer before reporting failure.
- Remove unused internal service code without changing public document generation APIs.
- Wait up to five minutes for npm registry metadata, retain a publication-attempt receipt and reconcile retries without republishing the inspected archive. Registry authorization errors and integrity mismatches continue to stop publication.
- Update stable installation instructions and documentation URLs, and repair repository-relative links to setup, security and API references.

## 0.6.0

- Execute generation and recovery through one native Medusa workflow; remove the unused waiting workflow, render Event Bus subscriber and execution-version compatibility path.
- Keep existing rendering engines, document progress, cancellation, retry, File publication and requester-only feedback.
- Bound asynchronous CSV/XLSX sources and add explicit streaming XLSX for text-only exports. Illustrated ExcelJS retains its document mode and optional isolated RSS guard.
- Document paginated, application-authorized catalogue snapshots for large XLSX and PDFKit line sheets, including measured image-memory limits.

## 0.5.1

- Fix release preparation by finding draft and published releases through the authenticated, paginated GitHub API.
- Read newly created drafts by their release ID and wait briefly for new tags to become visible. Conflicting tags, duplicate releases and authorization failures still stop publication.
- Keep document generation, templates, providers and Admin behavior unchanged.

## 0.5.0

December 10, 2026. First public release.

- Generate PDF, Excel and CSV documents inside Medusa with built-in React PDF, PDFMake, PDFme and Excel rendering engines.
- Define reusable templates and submit typed data from application buttons, server actions or workflows.
- Follow asynchronous generation in the Documents Admin dashboard, with retry, cancellation, progress and actionable errors.
- Preview PDFs and spreadsheets, download files, and use public or temporary private links through Medusa File.
- Classify documents with typed tags and application metadata.
- Record the user, workflow or system requesting a generation. Accepted retries retain the original creation date and record their new requester.
- Show optional completion toasts only to the requesting Admin user, including after navigation. Automatic workflows remain silent.
- Continue persisted workflows after Ready or react through Medusa's native `document.ready` event.
- Include English guides, provider examples, integration recipes and screenshots, with bilingual documentation on Manta.
