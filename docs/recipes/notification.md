# Notify in Admin and show a ready toast

Continue after admission. A native Medusa event creates a persistent notification; an application watcher can also show a toast while the user works on another page.

## Listen to the native completion event

Documents emits `DOCUMENT_READY_EVENT` (`document.ready`) after successful File upload and the committed Ready transition. Its payload contains only `job_id` and `file_id`. The application subscriber retrieves any business context it needs from the job.

| Field | Type | Meaning |
| --- | --- | --- |
| `job_id` | `string` | Saved document job ID. |
| `file_id` | `string` | Stored File ID for the Ready document. |

Delivery is at least once. Use `job_id` as the application idempotency key. A temporary Event Module failure does not invalidate the Ready document; pending delivery is retried by reconciliation. Existing Ready documents are not announced retroactively when upgrading.

## Create the application subscriber

Create `src/subscribers/document-ready-feed.ts`. This example chooses Admin recipients from trusted application ownership and limits notifications to its own source reference. Adapt that selection to your application. It verifies the real Ready job and File, then creates a feed notification with a stable idempotency key.

**src/subscribers/document-ready-feed.ts**

```ts
import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import { Modules } from "@medusajs/framework/utils"
import { DOCUMENT_READY_EVENT, type DocumentJob, type DocumentReadyEventData } from "@mantajs/documents"

export default async function documentReadyFeed({ event, container }: SubscriberArgs<DocumentReadyEventData>) {
  const documents = container.resolve<{ retrieveDocumentJob(id: string): Promise<DocumentJob> }>("manta_documents")
  const job = await documents.retrieveDocumentJob(event.data.job_id)
  // The application decides which document completions merit a notification.
  if (job.source_ref !== "application:completion-reactions" || !job.owner_scope.startsWith("merchant:")) return
  if (job.status !== "ready" || job.file_id !== event.data.file_id) throw new Error("Ready event does not match persisted job")
  const file = await container.resolve(Modules.FILE).retrieveFile(event.data.file_id)
  await container.resolve(Modules.NOTIFICATION).createNotifications({
    to: job.owner_scope.slice("merchant:".length),
    channel: "feed", template: "document-ready",
    trigger_type: DOCUMENT_READY_EVENT,
    resource_id: job.id, resource_type: "document",
    idempotency_key: `document-ready:${job.id}`,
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

## Show a toast across Admin pages

Create `src/admin/lib/watch-document.ts`. After the background action returns 202, the widget calls `watchDocument(jobId)` and immediately releases its button. The watcher lives in an application module, so it continues across Admin page navigation, independently of the widget.

The watcher checks the job status, then polls the native notification feed for the notification created by the subscriber. Once it finds the matching job, it shows Medusa’s success toast with an Open Documents action. The button uses the same [demo widget](https://mantajs.com/docs/medusa-plugins/documents/recipes/button-loader/#button).

**src/admin/lib/watch-document.ts**

```ts
import { toast } from "@medusajs/ui"

// Session-local application watcher. A widget unmount does not stop these polls.
// A full reload clears them; the server job and persisted Admin notification remain.
const watched = new Set<string>()
const openDocuments = {
  label: "Open Documents",
  altText: "Open the Documents page",
  onClick: () => window.location.assign("/app/documents"),
}

export function watchDocument(jobId: string): void {
  if (watched.has(jobId)) return
  watched.add(jobId)
  void pollDocument(jobId)
}

async function pollDocument(jobId: string): Promise<void> {
  const deadline = Date.now() + 120000
  try {
    const actorResponse = await fetch("/admin/users/me", { credentials: "include", signal: AbortSignal.timeout(10000) })
    if (!actorResponse.ok) throw new Error("Your Admin session ended. Check Documents after signing in.")
    const actorId = (await actorResponse.json()).user.id
    while (Date.now() < deadline) {
      const response = await fetch(`/admin/manta/documents/${encodeURIComponent(jobId)}`, {
        credentials: "include",
        signal: AbortSignal.timeout(Math.min(10000, Math.max(1, deadline - Date.now()))),
      })
      if (!response.ok) throw new Error("Unable to follow this document. Check Documents for its current status.")
      const { document } = await response.json()
      if (document.status === "failed" || document.status === "cancelled") {
        throw new Error(`Document ${document.status}. Check Documents for details.`)
      }
      if (document.status === "ready") {
        if (!document.file_id) throw new Error("Ready document has no File")
        // Observe the real persisted notification created by the server subscriber.
        // Bounded to the latest 100 feed items; deadline falls back to the persisted feed.
        const feedResponse = await fetch("/admin/notifications?channel=feed&limit=100&fields=%2Bstatus", {
          credentials: "include",
          signal: AbortSignal.timeout(Math.min(10000, Math.max(1, deadline - Date.now()))),
        })
        if (!feedResponse.ok) throw new Error("Unable to read Admin notifications. Check Documents for its current status.")
        const feed = await feedResponse.json()
        const notification = feed.notifications.find((item: { resource_id?: string; status?: string }) => item.resource_id === jobId && item.status === "success")
        if (notification) {
          const currentActor = await fetch("/admin/users/me", { credentials: "include", signal: AbortSignal.timeout(Math.min(10000, Math.max(1, deadline - Date.now()))) })
          if (!currentActor.ok || (await currentActor.json()).user.id !== actorId) return
          toast.success("Document ready", { id: `document-ready:${jobId}`, description: document.filename, duration: 15000, action: openDocuments })
          return
        }
      }
      await new Promise<void>(resolve => window.setTimeout(resolve, Math.min(1000, Math.max(1, deadline - Date.now()))))
    }
    throw new Error("Waiting timed out. The document may still finish. Check Documents or your Admin notifications.")
  } catch (error) {
    toast.error("Document unavailable", {
      id: `document-ready:${jobId}`,
      description: error instanceof Error ? error.message : "Unable to follow this document.",
      action: openDocuments,
    })
  }
  // Retain only the job ID for deduplication during this loaded Admin session.
  // No polling timers remain after success, failure, cancellation, or deadline.
}
```

This example stops after two minutes and reads the latest 100 feed items. Adapt pagination and delivery to your application’s volume. A full reload ends the browser watcher; the server job and persistent notification remain available. Failed, Cancelled, an unavailable session or a timeout ends polling. No browser event subscription is implied.

## Leave the page and open the ready document

![Native Admin feed notification from the real document.ready event](../images/document-ready-admin-notification.png)

Generate in background releases the button after admission. The subscriber adds the notification after Ready.

Use the [demo application action and widget](https://mantajs.com/docs/medusa-plugins/documents/recipes/button-loader/#server-action) with background mode and its source reference. The same saved job becomes Ready; its server event produces the visible Admin notification. Repeated delivery of that job does not duplicate this example’s notification.

![Native Medusa success toast on the Orders page with an Open Documents action](../images/document-ready-toast.png)

The user has left Documents. When the subscriber’s notification becomes available, the application shows a ready toast; Open Documents returns to the list.
