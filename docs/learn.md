# Follow an invoice from the order to the finished file

Emma Reed has ordered two Jackets and one Backpack from Northstar Supply. The team needs an invoice it can find again, and Emma needs a safe way to receive it. This lesson follows that same order, NS-1042, through the document journey.

## 1. Start with the business record

![One order, two inputs. Order NS-1042: Emma Reed: 2 Jackets + 1 Backpack Items subtotal: EUR 377.00; Prepare data + choose template: Data snapshot: customer, lines, amounts Template: layout, PDFMake, PDF, version; Save the generation request: Keep the data and template reference. Template code stays in application files.](images/invoice-inputs-en.svg)

The application prepares two distinct inputs. The template controls the layout; the order supplies the amounts.

The order holds the products, quantities and amounts. The invoice layout decides where that information appears on the page. These are separate inputs: changing a layout does not change what Emma ordered.

The application reads the order on the server, prepares a snapshot and imports its invoice template. The browser's Generate invoice button requests that action. It does not supply authoritative prices, customer ownership or executable template code.

In the [first invoice](installation.md), PDFMake interprets a template callback. The invoice declaration selects PDFMake, its PDF format, tags and layout version. The action submits that template with the order data. Documents keeps the serializable request after the original HTTP action returns.

## 2. Know what the team is waiting for

![Accepted is not Ready. Queued: request saved: The record exists before dispatch. The HTTP action can return 202.; Dispatch through workflow + Redis: The queue delivers work to the worker. The saved request survives dispatch failure.; Render template + data: The worker loads the template revision. PDFMake produces the invoice bytes.; Store the generated file: The configured provider stores the bytes. Its upload must finish successfully.; Ready: stored File ID: The document now refers to the stored file. The Admin can open the invoice preview.](images/invoice-lifecycle-en.svg)

The saved job is the durable record. Dispatch, rendering and File storage happen before Ready.

An accepted request is not yet a finished PDF. It may wait for a worker, run through the template's rendering engine and then upload through Medusa File. Ready means the generation has committed a stored file reference.

The Documents table shows this journey. Open the row to review the request and its file. A PDF preview stays inside the Admin; a spreadsheet uses a read-only sheet view.

When something fails, the saved request remains visible. Retry starts another attempt using that request's input, tags and metadata. Keep the referenced template version available to the worker. Cancellation asks active work to stop; allow it to settle before treating it as cancelled.

A stable idempotency key lets the application replay the same generation request. If the application changes its data or template revision, it must choose the appropriate new generation identity rather than silently treating that change as the same document.

## 3. Decide who may receive the file

![Emma’s invoice stays private. Request a private invoice: Associate it with Order NS-1042. Use verified private File storage.; Keep the record and stored file: Documents keeps the File ID. The File provider enforces storage access.; Authenticate + verify ownership: Is the caller Emma? Does Order NS-1042 belong to her?; Deliver only after the checks pass: Stream the Ready private PDF, or return a supported temporary URL.](images/invoice-access-en.svg)

The application checks the real order owner before serving the file. Metadata alone does not grant access.

Northstar Supply can share a public price list with prospects. Emma's invoice is private. The application chooses that visibility when it requests generation; the configured File provider must enforce the corresponding storage behaviour.

A Ready document keeps its File ID. Authorized Admin users can download through Documents. A File provider can also return a public or temporary link. Its capabilities and expiry policy determine what sharing is available.

To show Emma her invoice in a customer account, the application authenticates her and checks that the linked order belongs to her before returning bytes or a temporary URL. A tag, a document ID or an order ID in metadata is context, not proof of permission. See the [private customer invoice recipe](use-cases.md).

## 4. Reuse the flow for another document

![Change the document, keep the flow. Choose the business document: Invoice: order data + PDFMake template Line sheet: products + Excel template; Use the same generation lifecycle: Save request → dispatch → render → store Keep status, attempts and File reference.; Choose what happens next: Return immediately after submission, or wait in a stored workflow for Ready.](images/document-reuse-en.svg)

The engine and business data change with the template. The document lifecycle remains shared.

A quote, packing slip or customs document can use another template and data snapshot. The application supplies the required business data and decides when generation should happen. Documents supplies the common request, lifecycle, File storage and Admin library.

An illustrated line sheet uses the Excel template's sheets and columns. A React PDF layout uses React PDF components. PDFme uses its own PDF template model. These formats keep their own authoring rules while sharing the same generation lifecycle.

The application can continue immediately after submission, or let a native persisted workflow wait for Ready before its next step. A notification after generation is an application step following that successful wait. Documents does not independently send the message or emit a public Ready webhook.

[Choose a template technology](providers/index.md) · [Build an integration](use-cases.md) · [Look up an interface](api.md)

## How the Medusa pieces work together

![Who owns each part?. Business decisions + integration: Read the order and authorize the caller. Own templates, data, links and notifications.; Generation + durable tracking: Module: request, status, attempts, File ID. Worker: run the selected rendering engine.; Infrastructure + storage: Workflow and Redis: dispatch and resume. File: store bytes through its provider.](images/medusa-responsibilities-en.svg)

Documents coordinates generation inside Medusa. Business rules and customer authorization belong to the application.

The **Documents module** keeps the saved request, status, attempts and File reference. It gives the Admin library a durable record to display.

A **workflow** coordinates an action. A simple action submits generation and returns; a persisted parent workflow can wait for Ready before sending a message or continuing another business task.

The **queue** carries accepted work to a worker so the button can return while the file is generated. The worker reads the saved request and uses the matching application template version.

The **rendering engine** turns that template's layout and data into file bytes. React PDF composes React document components, PDFMake lays out text and tables, PDFme fills positioned fields, and Excel builds sheets and rows.

**Medusa File** stores the completed bytes through the application's configured storage provider. Documents retains its File ID. The application decides who may receive the file and checks that permission when serving a customer.
