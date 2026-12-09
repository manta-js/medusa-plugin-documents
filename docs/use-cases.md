# Integration use cases

## Generate from an Admin action

An application button calls the dedicated authenticated POST route with a configured provider and small source reference. Show the returned queued job immediately. Poll status/progress, allow cancellation, and enable download only when ready. Do not make an HTTP request wait for the renderer. The native Documents page implements this follow/control pattern.

![Actual native Medusa Documents page with a running job and cancellation](images/running.png)

After generation, the same library exposes the authorized download. These are screenshots from the independent native application using synthetic data, not mockups.

![Actual native Medusa Documents library with ready catalogues](images/admin.png)

## Generate from a workflow

Authorize the business source, freeze its revision, then call `submitDocumentJob`. Persist the returned job ID alongside the source if needed. A subsequent action reads the job status/File key. Documents owns its internal durable waiting workflow; the caller should not expose that workflow's completion API to the browser.

## Application-owned PDF template

Choose the PDFKit or React PDF adapter and install that renderer in the host. Register a trusted template callback/module in configuration. Send `{templateRef,data}` to that adapter. The application controls layout/fonts/branding/translations and uses the renderer's own APIs. Changing template code does not silently change an already-ready document: use versioned registrations/idempotency keys when regeneration is needed.

## Illustrated product export

The application prepares a frozen manifest or a revisioned paginated source. Stream rows from that source rather than embedding10000products/images in Redis payloads. PDFKit template code lays out pages and checks cancellation between products. XLSX source code provides scalar cells and trusted image paths. Use thumbnails sized for the output. Progress updates should be batched rather than writing one database transaction for every pixel/record.

The current experiment uses10000distinct160×120PNG thumbnails, not a repeated cached image. Full parse/count/image checks and measured resource budgets belong to the qualification receipt. This profile does not qualify original high-resolution photography or arbitrarily large datasets. ExcelJS's image-capable ZIP output is buffered; a paged source alone does not make XLSX constant-memory.

![Page 834 of the 1667-page qualification PDF](images/catalogue-example.png)

This layout belongs to the experimental consuming application. It demonstrates the generated output; it is not a template installed by Documents.

## Store and share

The engine stores through the configured File module and records the File key, checksum, MIME and size. An app may expose its own authorized source route or deliberately use public storage. Signed URLs are an optional File-provider/access integration, not a Documents prerequisite. Email attachments, line-sheet business layouts and buyer permissions belong to the consuming application/domain plugin.
