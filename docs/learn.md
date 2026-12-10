# How Documents works

Prepare a template, submit its data, then choose how your application continues: carry on immediately or resume a workflow when the file is ready.

## 1. Prepare the template

![Diagram: a template declaring engine, format and optional tags, and typed JSON data validated by the application, are submitted together via submitDocumentJob. Documents saves the request and returns a job id, a worker renders with the declared engine, the file is stored via Medusa File and Admin shows it ready.](images/template-flow-en.svg)

Prepare a template with its engine, then submit it with application data; Documents follows generation and links the stored File.

Prepare the layout before requesting generation. The template declares its rendering engine, output format and optional tags. Use React PDF components, PDFMake definitions, PDFme schemas, or Excel sheets and columns.

[PDF templates](https://mantajs.com/docs/medusa-plugins/documents/providers/) · [Excel and CSV templates](https://mantajs.com/docs/medusa-plugins/documents/providers/excel/)

## 2. Request generation

Your button, server action or workflow submits the prepared template with the application’s data. Documents saves the request and returns its job ID. The worker will generate the file in the background.

Waiting for admission confirms that the request is saved. The returned job is not the finished PDF or workbook.

## 3. Continue while the file is generated

![A real queued document in the Medusa Documents dashboard](images/document-generation-queued.png)

Queued: the request is saved and waiting for the worker.

This is the fire-and-forget path: after admission, the application continues its work. A parent workflow can move to its next step without waiting for the file.

Documents shows Queued, Running, Uploading and Ready as the request progresses. If generation fails, the same page shows the error and retry control. Your team can follow the work without keeping the original screen or action open.

## 4. Open and share the ready document

![The same document is Ready after the worker stores its file](images/document-generation-ready.png)

Ready: rendering and File upload succeeded. The row opens the preview.

When rendering and storage succeed, Documents keeps the File ID and marks the job Ready. Open its row for the preview and details, or download the file.

- Public: the configured File provider can return a public URL for sharing.
- Private: authorized Admin users can download the file. A supported File provider can return a temporary signed URL.

Choose public or private visibility when submitting generation. Medusa File and its provider handle storage and supported URLs, including signing and expiry. The application controls customer access before issuing a private download or link. [File access](https://mantajs.com/docs/medusa-plugins/documents/security/).

## 5. Optionally continue a workflow after Ready

If the next action needs the generated file, add the native durable wait step to your application workflow. That workflow waits while the worker generates the document. Other requests and workers keep running. Once Ready, the workflow resumes with the job ID and File ID.

The next step can send a notification, prepare delivery or emit an application event for a subscriber. Our [notification recipe](https://mantajs.com/docs/medusa-plugins/documents/recipes/notification/) emits `app.document.ready` after the wait succeeds. Your application defines and emits this event.

### Fire and forget or wait?

Both paths use the same asynchronous generation engine. Fire and forget returns after admission; a workflow with a wait step resumes only when the file is ready. This is a workflow continuation, not a synchronous rendering switch or a long-running HTTP download request.

If the document fails or is cancelled, the wait step fails and the action after Ready does not run. [Workflow interfaces](https://mantajs.com/docs/medusa-plugins/documents/api/#continue-a-persisted-workflow-after-ready).
