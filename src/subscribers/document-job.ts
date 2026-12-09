import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { DOCUMENT_JOB_EVENT, processDocumentJob } from "../async";
export default async function documentJobSubscriber({
  event: { data },
  container,
}: SubscriberArgs<{ job_id: string }>) {
  await processDocumentJob(container, data.job_id);
}
export const config: SubscriberConfig = {
  event: DOCUMENT_JOB_EVENT,
  context: { subscriberId: "manta-document-job-worker" },
};
