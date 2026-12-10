import type { DocumentTemplateDescriptor } from "./template-catalog";
export type { DocumentTemplateDescriptor, TemplateMetadata, TemplateMetadataRegistry } from "./template-catalog";
import type { Readable } from "node:stream";
import type { MedusaContainer } from "@medusajs/framework/types";
import type { JsonValue } from "./types";

export type DocumentJobStatus =
  "queued" | "running" | "uploading" | "ready" | "failed" | "cancelled";
export type DocumentJobInput = Record<string, JsonValue>;
/** Server-owned identity carried through the atomic resource claim. */
export type DocumentExecutionIdentity = { execution_version: number; workflow_transaction_id?: string | null };
/** Generic application-owned JSON, separate from provider input and authorization. */
export type DocumentMetadata = Record<string, JsonValue>;
/** Trusted server provenance, independent of document authorization. */
export type DocumentRequester =
  | { type: "user"; id: string; name: string | null }
  | { type: "workflow"; name: string }
  | { type: "system"; name?: string };
export interface DocumentJobRequest<Tag extends string = string> {
  requested_by?: DocumentRequester;
  tags?: readonly Tag[];
  metadata?: DocumentMetadata | null;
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
export interface DocumentJob extends Omit<DocumentJobRequest, "requested_by"> {
  requested_by?: DocumentRequester | null;
  execution_version?: number;
  id: string;
  requested_at?: string | Date | null;
  status: DocumentJobStatus;
  fingerprint: string;
  attempt_id: string | null;
  attempt_count: number;
  recovery_count?: number;
  progress: DocumentJobProgress | null;
  checkpoint: DocumentJobInput | null;
  file_id: string | null;
  public_url?: string | null;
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
  /** Trusted server template layout for custom template engines; never persisted as job input. */
  template?: unknown;
  reportProgress(progress: DocumentJobProgress): Promise<void>;
  saveCheckpoint(checkpoint: DocumentJobInput): Promise<void>;
}
/** Describes provider-owned authoring; the engine does not interpret templates. */
export interface DocumentTemplateEngine {
  readonly engine: string;
  readonly format: string;
  readonly documentation?: string;
}
export interface AsyncDocumentProvider {
  readonly templating?: DocumentTemplateEngine;
  readonly id: string;
  readonly formats: readonly string[];
  readonly mimeTypes: Readonly<Record<string, string>>;
  listTemplates?(): readonly DocumentTemplateDescriptor[] | Promise<readonly DocumentTemplateDescriptor[]>;
  getTemplatePreviewInput?(ref: string, version?: string, mode?: "example" | "structure"): Record<string, unknown> | undefined | Promise<Record<string, unknown> | undefined>;
  validate?(input: DocumentJobInput, format?: string, template?: unknown): void | Promise<void>;
  generate(context: DocumentGenerationContext): Promise<DocumentArtifact>;
}
