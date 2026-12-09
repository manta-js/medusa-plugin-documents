import type { Readable } from "node:stream";
import type { MedusaContainer } from "@medusajs/framework/types";
import type { JsonValue } from "./types";

export type DocumentJobStatus =
  "queued" | "running" | "uploading" | "ready" | "failed" | "cancelled";
export type DocumentJobInput = Record<string, JsonValue>;
export type DocumentRequester = {
  actor_type: "user" | "customer" | "api-key" | "system";
  actor_id: string;
};
export interface DocumentJobRequest {
  requested_by?: DocumentRequester | null;
  provider_id: string;
  format: string;
  filename: string;
  input: DocumentJobInput;
  owner_scope: string;
  idempotency_key: string;
  source_ref?: string;
  source_revision?: string;
  access?: "public" | "private";
}
export interface DocumentJobProgress {
  completed: number;
  total?: number;
  phase?: string;
}
export interface DocumentJob extends DocumentJobRequest {
  id: string;
  status: DocumentJobStatus;
  fingerprint: string;
  attempt_id: string | null;
  attempt_count: number;
  progress: DocumentJobProgress | null;
  checkpoint: DocumentJobInput | null;
  file_id: string | null;
  mime_type: string | null;
  byte_size: number | null;
  checksum: string | null;
  error_code: string | null;
  cancel_requested: boolean;
  workflow_transaction_id?: string | null;
  workflow_step_id?: string | null;
  lease_expires_at?: string | Date | null;
  heartbeat_at?: string | Date | null;
  created_at?: string | Date;
  updated_at?: string | Date;
}
export type DocumentArtifact =
  | { path: string; mime_type: string; stream?: never }
  | { stream: Readable; mime_type: string; path?: never };
export interface DocumentGenerationContext {
  input: DocumentJobInput;
  format: string;
  outputPath: string;
  workspacePath: string;
  signal: AbortSignal;
  job_id: string;
  attempt_id: string;
  container: MedusaContainer;
  checkpoint: DocumentJobInput | null;
  reportProgress(progress: DocumentJobProgress): Promise<void>;
  saveCheckpoint(checkpoint: DocumentJobInput): Promise<void>;
}
export interface AsyncDocumentProvider {
  readonly id: string;
  readonly formats: readonly string[];
  readonly mimeTypes: Readonly<Record<string, string>>;
  validate?(input: DocumentJobInput): void | Promise<void>;
  generate(context: DocumentGenerationContext): Promise<DocumentArtifact>;
}
