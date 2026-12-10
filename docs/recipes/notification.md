# Create a persistent notification after Ready

Use Medusa’s native document.ready event to create a persistent notification or another server-side effect. The native Admin completion toast works independently.

## Listen to the native completion event

Documents emits `DOCUMENT_READY_EVENT` (`document.ready`) after successful File upload and the committed Ready transition. Its payload contains only `job_id` and `file_id`. The application subscriber retrieves any business context it needs from the job.

| Field | Type | Meaning |
| --- | --- | --- |
| `job_id` | `string` | Saved document job ID. |
| `file_id` | `string` | Stored File ID for the Ready document. |

Delivery is at least once. Use `job_id` as the application idempotency key. A temporary Event Module failure does not invalidate the Ready document; pending delivery is retried by reconciliation. Existing Ready documents are not announced retroactively when upgrading.

## Create the application subscriber

Create `src/subscribers/document-ready-feed.ts`. This example uses the trusted recorded user requester as recipient and limits itself to its application source. System and workflow origins are silent. Adapt routing to your application’s business rules.

**src/subscribers/document-ready-feed.ts**

```ts
import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import { Modules } from "@medusajs/framework/utils"
import { DOCUMENT_READY_EVENT, type DocumentJob, type DocumentReadyEventData } from "@mantajs/documents"

export default async function documentReadyFeed({ event, container }: SubscriberArgs<DocumentReadyEventData>) {
  const documents = container.resolve<{ retrieveDocumentJob(id: string): Promise<DocumentJob> }>("manta_documents")
  const job = await documents.retrieveDocumentJob(event.data.job_id)
  // The application decides which document completions merit a notification.
  if (job.source_ref !== "application:completion-reactions" || job.requested_by?.type !== "user" || !job.requested_at) return
  if (job.status !== "ready" || job.file_id !== event.data.file_id) throw new Error("Ready event does not match persisted job")
  const file = await container.resolve(Modules.FILE).retrieveFile(event.data.file_id)
  const requestedAt = typeof job.requested_at === "string" ? job.requested_at : job.requested_at.toISOString()
  await container.resolve(Modules.NOTIFICATION).createNotifications({
    to: job.requested_by.id,
    channel: "feed", template: "document-ready",
    trigger_type: DOCUMENT_READY_EVENT,
    resource_id: job.id, resource_type: "document",
    idempotency_key: `document-ready:${job.id}:${requestedAt}`,
    data: { title: "Document ready", description: `${job.filename} is ready. Open Documents to preview or download.`, job_id: job.id, file_id: file.id },
  })
  container.resolve("logger").info(`Application handled document.ready: ${job.id}, File ${file.id}`)
}
export const config: SubscriberConfig = { event: DOCUMENT_READY_EVENT }
```

## Use the native Admin notification feed

The event runs on the server. To make the notification visible in Admin, this application configures Medusa’s Notification module with a local feed provider. The provider sends no email or external message; native Admin reads its stored feed notifications.

**src/modules/admin-feed/service.ts**

```ts
import { AbstractNotificationProviderService } from "@medusajs/framework/utils"
// The native Notification module stores feed messages. No external delivery is needed.
export default class AdminFeed extends AbstractNotificationProviderService {
  static identifier = "application-admin-feed"
  async send() { return {} }
}
```

**src/modules/admin-feed/index.ts**

```ts
import { ModuleProvider, Modules } from "@medusajs/framework/utils"
import AdminFeed from "./service"
export default ModuleProvider(Modules.NOTIFICATION, { services: [AdminFeed] })
```

**medusa-config.ts · merge Notification module registration**

```ts
// Add this entry to medusa-config.ts modules. This provider only delivers native Admin feed.
export const adminFeedModule = {
  resolve: "@medusajs/medusa/notification",
  options: { providers: [{ resolve: "./src/modules/admin-feed", id: "admin-feed", options: { channels: ["feed"] } }] },
}
```

The provider, recipient selection and UI channel are application integration. The Documents plugin supplies the completion event and the generated File.

## Verify the persistent notification

![Native Admin feed notification from the real document.ready event](../images/document-ready-admin-notification.png)

Generate in background releases the button after admission. The subscriber adds the notification after Ready.

Use the [demo application action and widget](https://docs.mantajs.com/docs/medusa-plugins/documents/recipes/button-loader/#server-action) with background mode and its source reference. The same saved job becomes Ready; its server event produces the visible Admin notification. Repeated delivery of that job does not duplicate this example’s notification.

For the standard completion toast, use the [native UI watcher](https://docs.mantajs.com/docs/medusa-plugins/documents/recipes/button-loader/#native-completion-toast). This recipe adds a persistent notification as an application integration.
