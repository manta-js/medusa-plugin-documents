export type DocumentFormat = string;
export type JsonValue =
  null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type JsonSchema = {
  type: "object" | "array" | "string" | "number" | "integer" | "boolean";
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  maxLength?: number;
  maxItems?: number;
  additionalProperties?: boolean;
};
export interface DocumentTemplate {
  handle: string;
  version: number;
  provider_id: string;
  format: DocumentFormat;
  definition: Record<string, unknown>;
  data_schema: JsonSchema;
}
export interface GenerateDocumentInput {
  owner_scope: string;
  source_ref: string;
  source_revision: string;
  template_handle: string;
  template_version: number;
  format: DocumentFormat;
  data: Record<string, JsonValue>;
  idempotency_key: string;
  filename: string;
  access?: "public" | "private";
}
export interface GeneratedDocument {
  id: string;
  status: "generating" | "ready" | "failed";
  owner_scope: string;
  fingerprint: string;
  attempt_id?: string;
  idempotency_key: string;
  file_id?: string | null;
  filename: string;
  mime_type: string;
  byte_size?: number | null;
  checksum?: string | null;
  error_code?: string | null;
}
export interface DocumentGenerationProvider {
  readonly id: string;
  readonly formats: readonly DocumentFormat[];
  readonly mimeTypes?: Readonly<Record<string, string>>;
  generate(
    template: DocumentTemplate,
    data: Record<string, JsonValue>,
  ): Promise<Buffer>;
}
export interface DocumentRepository {
  find(scope: string, key: string): Promise<GeneratedDocument | undefined>;
  create(data: Record<string, unknown>): Promise<GeneratedDocument>;
  update(
    data: Record<string, unknown>,
    expectedAttemptId?: string,
  ): Promise<GeneratedDocument>;
}
export interface DocumentFileService {
  createFiles(input: {
    filename: string;
    mimeType: string;
    content: string;
    access: "public" | "private";
  }): Promise<{ id: string; url: string }>;
  deleteFiles(id: string): Promise<void>;
}
