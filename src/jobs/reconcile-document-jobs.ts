import type { MedusaContainer } from "@medusajs/framework/types";
import { reconcileDocumentJobs } from "../async";
export default async function reconcile(container: MedusaContainer) {
  await reconcileDocumentJobs(container);
}
export const config = {
  name: "manta-reconcile-document-jobs",
  schedule: "* * * * *",
};
