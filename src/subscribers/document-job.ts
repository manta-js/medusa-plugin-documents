import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { DOCUMENT_JOB_EVENT } from "../async";
import { wakeDocumentWorker } from "../lib/document-worker";
import { DOCUMENTS_MODULE } from "../modules/documents";
import type DocumentsModuleService from "../modules/documents/service";
export default async function documentJobSubscriber({
  event: { data },
  container,
}: SubscriberArgs<{ job_id: string }>) {
  const service = container.resolve<DocumentsModuleService>(DOCUMENTS_MODULE);
  // During upgrade, old broker deliveries must not bypass the v2 native driver.
  if (typeof service.retrieveDocumentJob === "function") {
    const job = await service.retrieveDocumentJob(data.job_id);
    if (job.execution_version === 2) return;
  }
  wakeDocumentWorker(container, data.job_id);
}
export const config: SubscriberConfig = {
  event: DOCUMENT_JOB_EVENT,
  context: { subscriberId: "manta-document-job-worker" },
};
