# How Documents works

Prepare a template, submit application data, then follow a durable generation job to its stored file.

## 1. Prepare a template

![Diagram: a template declaring engine, format and optional tags, and typed JSON data validated by the application, are submitted together via submitDocumentJob. Documents saves the request and returns a job id, a worker renders with the declared engine, the file is stored via Medusa File and Admin shows it ready.](images/template-flow-en.svg)

Prepare a template with its engine, then submit it with application data; Documents follows generation and links the stored File.

A template declares an ID, version, rendering engine, output format, tags and native layout. Author the layout in React PDF components, PDFMake definitions, PDFme schemas or Excel sheets and columns. Deploy its declaration with the application.

[Compare PDF template engines](https://mantajs.com/docs/medusa-plugins/documents/providers/)

[Prepare an Excel template](https://mantajs.com/docs/medusa-plugins/documents/providers/excel/)

## 2. Submit template and data

The application chooses the event or action that requests a document, checks authorization, reads its business context and prepares a JSON snapshot. Trusted server code imports the prepared template and calls `submitDocumentJob` with `template`, `data` and request options.

Tags classify the document. JSON metadata carries application references used to find it again. A stable idempotency key identifies the request; change the key when its data or template revision changes.

## 3. Follow asynchronous generation

Documents saves the job before dispatching it to a worker. The worker runs the selected engine, uploads the result through Medusa File and marks the document Ready with its File ID. The Admin library shows status, progress and errors, with retry and cancellation controls.

Admission returns a job, not the finished file. To continue a native workflow after generation, use the submit and await workflow steps.

## 4. Use the stored result

Authorized merchants preview and download results in Admin. The application chooses public or private visibility and controls customer delivery. It can expose an authorized download route, attach the result to a notification or list documents beside a business record.

[Integration recipes](https://mantajs.com/docs/medusa-plugins/documents/use-cases/)
