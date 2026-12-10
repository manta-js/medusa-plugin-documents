# Changelog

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
