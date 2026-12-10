# How Documents works

Prepare a template and supply its data. Documents generates and stores the file in the background. Your application chooses whether to continue immediately, wait in a workflow, or show progress on a button.

## 1. Prepare the template

![Diagram: a template declaring engine, format and a provider-native JSON layout, and typed JSON data validated by the application are submitted together via submitDocumentJob. The job is saved, a worker renders, the file is stored via Medusa File and the job is Ready. The server EventBus then emits document.ready with job_id and file_id to an application subscriber.](images/template-flow-en.svg)

Submit a template with application data; once the File is stored and the job is Ready, the server emits document.ready to your subscribers.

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

## Choose what happens next

The document lifecycle above is the same in all three cases. These choices control what your application does while generation runs and when the file is ready.

### Continue a workflow after Ready

Add `awaitDocumentJobStep({ job_id: job.id })` after the submit step in a persisted Medusa workflow. That workflow pauses durably; its next step receives the File ID when the document becomes Ready. Other workflows and requests continue running.

[Complete recipe: add the wait step and a real action after Ready](https://mantajs.com/docs/medusa-plugins/documents/recipes/workflow-after-ready/). If the document fails or is cancelled, the wait step fails and the next action does not run.

### Keep a button loading until the result

![A real button spinner remains active after the generation request is admitted](images/generate-and-preview-pending.png)

The request is accepted, but the button is still waiting for the generated file.

HTTP 202 confirms the saved request. To keep the loader visible beyond that response, the button retains the job ID and follows its status until Ready, Failed or Cancelled. On Ready, it can open the preview or offer Download.

[Complete recipe: loader, terminal states and preview](https://mantajs.com/docs/medusa-plugins/documents/recipes/button-loader/). Closing the screen stops local waiting; it does not cancel the saved generation request.

### Continue immediately and react to the completion event

![An actual Admin notification created by the native document.ready subscriber](images/document-ready-admin-notification.png)

In this application, the subscriber creates a native Admin feed notification.

After the file is stored and Ready is committed, Documents publishes `document.ready` through Medusa’s Event Module. Your application can listen in a subscriber and trigger a notification, delivery or another business action without keeping the original workflow waiting.

The event is consumed on the server. Your application chooses how a notification reaches its interface. [Complete recipe: subscribe to document.ready and notify in Admin](https://mantajs.com/docs/medusa-plugins/documents/recipes/notification/).

All three cases use asynchronous generation. Waiting in a workflow or displaying a loader does not change the rendering engine into a synchronous HTTP operation.
