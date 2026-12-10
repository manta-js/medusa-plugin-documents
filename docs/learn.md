# How Documents works

Prepare a template and supply its data. Documents generates and stores the file in the background. Your application chooses whether to continue immediately, wait in a workflow, or show progress on a button.

## 1. Prepare the template

![Diagram: a template declaring engine, format and a provider-native JSON layout, and typed JSON data validated by the application are submitted together via submitDocumentJob. The job is saved, a worker renders, the file is stored via Medusa File and the job is Ready. Documents then emits document.ready with job_id and file_id through Medusa’s native events to an application subscriber.](images/template-flow-en.svg)

Submit a template with application data; once the File is stored and the job is Ready, document.ready is emitted through Medusa’s native events to your subscribers.

Prepare the layout before requesting generation. The template declares its rendering engine, output format and optional tags. Use React PDF components, PDFMake definitions, PDFme schemas, or Excel sheets and columns.

[PDF templates](https://docs.mantajs.com/docs/medusa-plugins/documents/providers/) · [Excel and CSV templates](https://docs.mantajs.com/docs/medusa-plugins/documents/providers/excel/)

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

Choose public or private visibility when submitting generation. Medusa File and its provider handle storage and supported URLs, including signing and expiry. The application controls customer access before issuing a private download or link. [File access](https://docs.mantajs.com/docs/medusa-plugins/documents/security/).

## Asynchronous generation: wait or react

By default, submitting a generation request returns as soon as the job is saved, with its job ID. An HTTP action responds with 202. This confirms admission; the worker produces the file afterward.

A calling workflow therefore continues to its next step. A button waiting only for that HTTP response also stops loading quickly. If the next action needs the finished file, choose where to wait, or continue now and react when it is ready.

### In a workflow: wait for the file

Place `awaitDocumentJobStep({ job_id: job.id })` after submission in a persisted Medusa workflow. The parent workflow waits durably. When the document is Ready, its next step receives the File ID and can use it. Other workflows and requests continue running.

[Complete recipe: add the wait step and the action that follows](https://docs.mantajs.com/docs/medusa-plugins/documents/recipes/workflow-after-ready/). Failed or Cancelled fails the wait step, so the dependent action does not run.

### On a button: keep loading until Ready

![A real button spinner remains active after the generation request is admitted](images/generate-and-preview-pending.png)

The request is accepted, but the button is still waiting for the generated file.

Keep the job ID returned with 202. The button periodically requests that job’s status (polling) and keeps loading while it is Queued, Running or Uploading. At Ready, it stops loading and opens the preview. Failed, Cancelled or a local timeout ends the wait with feedback.

[Complete recipe: polling, loading states and preview](https://docs.mantajs.com/docs/medusa-plugins/documents/recipes/button-loader/). Closing the screen stops this local wait; the registered job continues.

### In the background: a toast for the user who requested it

After admission, the user can keep working on another Admin page. The plugin’s native UI watcher follows the document status and shows a ready toast with Open Documents. Only the authenticated user who requested this generation is notified.

![The requesting Admin user receives the native document ready toast on another page](images/document-ready-toast.png)

Continue working while the file is generated. Open Documents returns to the document list.

Custom buttons start the native watcher with `watchDocument(document)`. Native generation and Retry actions use the same watcher. Automatic system and workflow requests are silent. A workflow explicitly started by a user can retain that user as requester.

The request records its requester and request date. Documents shows a user name, a workflow name, or System. A retry records who requested the new attempt while preserving the original Created date. [Requester and origin](https://docs.mantajs.com/docs/medusa-plugins/documents/data/#requester-and-origin).

The native toast is enabled by default and can be disabled through `admin.completion_toasts` in the plugin configuration. [Use the native watcher](https://docs.mantajs.com/docs/medusa-plugins/documents/recipes/button-loader/#native-completion-toast).

### React on the server with Medusa events

After File storage and Ready, Documents also emits `document.ready` through [Medusa’s Event Module](https://docs.medusajs.com/resources/infrastructure-modules/event). A subscriber can create a persistent notification, prepare a delivery, or perform another application action. This integration is independent of the native Admin toast.

[Complete recipe: a persistent Admin notification](https://docs.mantajs.com/docs/medusa-plugins/documents/recipes/notification/). Generation remains asynchronous; the workflow wait synchronizes the dependent step, and UI polling controls loading and toasts.
