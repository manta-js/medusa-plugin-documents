export type DocumentTagDefinition = { id: string; label: string };
export type DocumentRequester =
  | { type: "user"; id: string; name: string | null }
  | { type: "workflow"; name: string }
  | { type: "system"; name?: string };
export type DocumentRecord = {
  id: string;
  filename: string;
  status: string;
  format: string;
  access?: "public" | "private";
  file_id?: string;
  provider_id?: string;
  source_ref?: string;
  tags?: string[];
  created_at?: string;
  requested_by?: DocumentRequester | null;
  requested_at?: string | null;
  updated_at?: string;
  error_code?: string | null;
  error_message?: string | null;
  attempt_count?: number;
  cancel_requested?: boolean;
  pending_action?: "retry" | "cancel";
  byte_size?: number | null;
  progress?: { completed: number; total?: number; phase?: string } | null;
};
export type DocumentLink = { document_id: string; file_id?: string; url: string; access: "public" | "private"; expires_at: string | null };
