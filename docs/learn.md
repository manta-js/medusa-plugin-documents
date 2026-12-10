# How Documents works

Prepare a template and supply its data. Documents generates and stores the file in the background. Your application chooses whether to continue immediately, wait in a workflow, or show progress on a button.

## 1. Prepare the template

![Diagram: a template declaring engine, format and a provider-native JSON layout, and typed JSON data validated by the application are submitted together via submitDocumentJob. The job is saved, a worker renders, the file is stored via Medusa File and the job is Ready. Documents then emits document.ready with job_id and file_id through Medusa’s native events to an application subscriber.](images/template-flow-en.svg)

Submit a template with application data; once the File is stored and the job is Ready, document.ready is emitted through Medusa’s native events to your subscribers.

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

## Asynchronous generation: wait or react

By default, submitting a generation request returns as soon as the job is saved, with its job ID. An HTTP action responds with 202. This confirms admission; the worker produces the file afterward.

A calling workflow therefore continues to its next step. A button waiting only for that HTTP response also stops loading quickly. If the next action needs the finished file, choose where to wait, or continue now and react when it is ready.

### In a workflow: wait for the file

Place `awaitDocumentJobStep({ job_id: job.id })` after submission in a persisted Medusa workflow. The parent workflow waits durably. When the document is Ready, its next step receives the File ID and can use it. Other workflows and requests continue running.

[Complete recipe: add the wait step and the action that follows](https://mantajs.com/docs/medusa-plugins/documents/recipes/workflow-after-ready/). Failed or Cancelled fails the wait step, so the dependent action does not run.

### On a button: keep loading until Ready

![A real button spinner remains active after the generation request is admitted](images/generate-and-preview-pending.png)

The request is accepted, but the button is still waiting for the generated file.

Keep the job ID returned with 202. The button periodically requests that job’s status (polling) and keeps loading while it is Queued, Running or Uploading. At Ready, it stops loading and opens the preview. Failed, Cancelled or a local timeout ends the wait with feedback.

[Complete recipe: polling, loading states and preview](https://mantajs.com/docs/medusa-plugins/documents/recipes/button-loader/). Closing the screen stops this local wait; the registered job continues.

### In the background: notify when ready

After File storage and Ready, Documents emits `document.ready` through [Medusa’s Event Module](https://docs.medusajs.com/resources/infrastructure-modules/event). An application subscriber can send a notification, prepare a delivery, or perform another action. The original workflow has already continued.

![An actual Admin notification created by the native document.ready subscriber](images/document-ready-admin-notification.png)

In this application, the subscriber creates a native Admin feed notification.

In this example, the subscriber creates a persistent Admin notification. The interface also shows a success toast with an Open Documents action, even after the user has navigated to another Admin page.

![A real Medusa success toast on the Orders page after a background document finishes](images/document-ready-toast.png)

Continue working on another page. The toast confirms the file is ready; Open Documents returns to the document list.

The subscriber handles the Medusa event on the server. In the browser, a small application watcher polls the notification feed and displays the toast. It stays active across Admin navigation. A full reload ends that browser watcher; the persistent notification remains available.

[Complete recipe: native notification and a toast across Admin pages](https://mantajs.com/docs/medusa-plugins/documents/recipes/notification/).

Generation remains asynchronous in every case. The workflow wait synchronizes the next step with the result; UI polling controls the loader or the toast.
