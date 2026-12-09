import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { DOCUMENT_JOB_EVENT } from "../async";
import { wakeDocumentWorker } from "../lib/document-worker";
export default async function documentJobSubscriber({
  event: { data },
  container,
}: SubscriberArgs<{ job_id: string }>) {
  wakeDocumentWorker(container, data.job_id);
}
export const config: SubscriberConfig = {
  event: DOCUMENT_JOB_EVENT,
  context: { subscriberId: "manta-document-job-worker" },
};
