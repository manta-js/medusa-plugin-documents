export type DisplayDocument = {
  status: string;
  cancel_requested?: boolean;
  pending_action?: "retry" | "cancel";
  progress?: { completed: number; total?: number } | null;
};
type Color = "green" | "red" | "orange" | "blue" | "purple" | "grey";
const activeStates = ["queued", "running", "uploading"];

export function isDocumentActive(document: DisplayDocument): boolean {
  return document.pending_action === "retry" || activeStates.includes(document.status);
}

export function statusPresentation(document: DisplayDocument): { label: string; color: Color } {
  if (document.pending_action === "retry") return { label: "Starting", color: "blue" };
  if ((document.cancel_requested || document.pending_action === "cancel") && activeStates.includes(document.status))
    return { label: "Cancelling", color: "grey" };
  return ({
    queued: { label: "Queued", color: "grey" },
    running: { label: "Running", color: "blue" },
    uploading: { label: "Uploading", color: "blue" },
    ready: { label: "Ready", color: "green" },
    failed: { label: "Failed", color: "red" },
    cancelled: { label: "Cancelled", color: "grey" },
  } satisfies Record<string, { label: string; color: Color }>)[document.status]
    ?? { label: document.status, color: "grey" };
}

/** A percentage is shown only when the running provider has actually reported a valid total. */
export function generationProgress(document: DisplayDocument): number | null {
  if (document.status !== "running" || document.pending_action || document.cancel_requested) return null;
  const progress = document.progress;
  if (!progress || !Number.isFinite(progress.total) || !progress.total || progress.total <= 0 || !Number.isFinite(progress.completed)) return null;
  return Math.min(100, Math.max(0, Math.round(progress.completed / progress.total * 100)));
}

export function progressDescription(document: DisplayDocument): string {
  if (document.pending_action === "retry") return "Starting generation";
  if ((document.cancel_requested || document.pending_action === "cancel") && activeStates.includes(document.status))
    return "Cancelling generation";
  switch (document.status) {
    case "queued": return "Waiting for a worker";
    case "uploading": return "Saving file to storage";
    case "ready": return "File available for download";
    case "cancelled": return "Generation cancelled";
    case "failed": return "Generation failed";
    case "running": {
      const percentage = generationProgress(document);
      return percentage == null ? "Generating file" : `Generating file (${percentage}%)`;
    }
    default: return document.status;
  }
}

/** Plain origin text, shared by the table and document information. */
export function requestedByLabel(document: Pick<import("./document-record").DocumentRecord, "requested_by">): string {
  const requester = document.requested_by;
  if (!requester) return "Unknown";
  if (requester.type === "user") return requester.name || "Unknown";
  if (requester.type === "workflow") return `Workflow: ${requester.name}`;
  return requester.name ? `System: ${requester.name}` : "System";
}
