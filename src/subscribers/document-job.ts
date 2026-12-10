import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { DOCUMENT_JOB_EVENT } from "../async";
import { wakeDocumentWorker } from "../lib/document-worker";
export default async function documentJobSubscriber({
  event: { data },
  container,
}: SubscriberArgs<{ job_id: string }>) {
  // Release the global broker immediately. The atomic worker claim rejects v2
  // jobs, including a retry created after this legacy delivery was received.
  wakeDocumentWorker(container, data.job_id, { execution_version: 1 });
}
export const config: SubscriberConfig = {
  event: DOCUMENT_JOB_EVENT,
  context: { subscriberId: "manta-document-job-worker" },
};
