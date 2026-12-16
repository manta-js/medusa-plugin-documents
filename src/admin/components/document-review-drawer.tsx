import {useDate} from "@medusajs/dashboard/hooks";
import {DocumentSource} from "./document-source";
import type { DocumentsApiBase } from "../lib/admin-route";
import { Drawer, Input, StatusBadge, Text, TooltipProvider } from "@medusajs/ui";
import { Spinner } from "@medusajs/icons";
import { useId, useRef, type ReactNode } from "react";
import { DocumentPreviewPane } from "./document-preview";
import type { DocumentLink, DocumentRecord, DocumentTagDefinition } from "../lib/document-record";
import { DocumentTags } from "./document-tags";
import { generationProgress, isDocumentActive, progressDescription, requestedByLabel, statusPresentation } from "../lib/document-display";

function fileSize(bytes?: number | null) {
  if (bytes == null) return "Not available";
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 })} KB`;
}
function DocumentInformation({ document, link, tagDefinitions, preferCompanyOrders = false }: { document: DocumentRecord; link?: DocumentLink | null; tagDefinitions?: readonly DocumentTagDefinition[]; preferCompanyOrders?: boolean }) {
  const linkLabelId = useId();
  const {getFullDate}=useDate();
  return <div className="space-y-6 p-4">
    <Text weight="plus">Information</Text>
    <dl className="space-y-4 text-sm">{[
      ["Provider", document.provider_id || "Not available"],
      ["Source", <DocumentSource source={document.source_ref} preferCompanyOrders={preferCompanyOrders}/>],
      ["Visibility", document.access === "public" ? "Public" : document.access === "private" ? "Private" : "Not specified"],
      ["Format", document.format.toUpperCase()], ["File size", fileSize(document.byte_size)],
      ["Attempts", String(document.attempt_count ?? 0)],
      ["Requested by", requestedByLabel(document)],
      ["Requested at", document.requested_at ? getFullDate({date:document.requested_at,includeTime:true}) : "Unknown"],
      ["Created", document.created_at ? getFullDate({date:document.created_at,includeTime:true}) : "Not available"],
      ["Document ID", document.id],
    ].map(([label, value]) => <div key={label as string} className="space-y-1"><dt className="text-ui-fg-subtle">{label}</dt><dd className="break-words [overflow-wrap:anywhere]">{value}</dd></div>)}</dl>
    {document.tags?.length ? <div className="space-y-2"><Text size="small" className="text-ui-fg-subtle">Tags</Text><DocumentTags tags={document.tags} definitions={tagDefinitions}/></div> : null}
    {document.status === "ready" && link?.document_id === document.id && link.file_id === document.file_id && <div className="space-y-2">
      <Text id={linkLabelId} weight="plus">{link.access === "public" ? "Public link" : "Temporary link"}</Text>
      <Input aria-labelledby={linkLabelId} value={link.url} readOnly onFocus={event => event.currentTarget.select()}/>
      <Text size="small" className="text-ui-fg-subtle">{link.access === "public" ? "This link does not expire automatically." : link.expires_at ? `Expires ${getFullDate({date:link.expires_at,includeTime:true})}` : "Expiration is managed by the file provider."}</Text>
    </div>}
  </div>;
}
export function DocumentReviewDrawer({ document, actions, link, error, tagDefinitions, onClose, apiBase = "/admin/manta/documents" }: {
  apiBase?: DocumentsApiBase; document: DocumentRecord | null; actions?: ReactNode; link?: DocumentLink | null; error?: string; tagDefinitions?: readonly DocumentTagDefinition[]; onClose: () => void;
}) {
  const opener = useRef<HTMLElement | null>(null);
  const state = document && statusPresentation(document);
  const percentage = document && generationProgress(document);
  const active = !!document && isDocumentActive(document);
  return <TooltipProvider><Drawer open={!!document} onOpenChange={open => { if (!open) onClose(); }}>
    <Drawer.Content className="min-w-0 overflow-hidden sm:w-[calc(100vw-64px)] sm:max-w-6xl" aria-describedby="document-review-description" onOpenAutoFocus={() => { const active = window.document.activeElement; if (active instanceof HTMLElement) opener.current = active; }} onCloseAutoFocus={event => { if (opener.current?.isConnected) { event.preventDefault(); opener.current.focus(); } }}>
      <Drawer.Header className="min-w-0"><Drawer.Title className="truncate">{document?.filename || "Document"}</Drawer.Title><Drawer.Description id="document-review-description">Document information and preview</Drawer.Description></Drawer.Header>
      {document && state && <>
        <div className="flex shrink-0 flex-wrap items-center gap-3 border-b px-6 py-3"><StatusBadge color={state.color}>{state.label}</StatusBadge><Text size="small" className="text-ui-fg-subtle">{document.format.toUpperCase()} · {document.access === "public" ? "Public" : document.access === "private" ? "Private" : "Visibility not specified"}</Text>{active && <Text size="small" className="text-ui-fg-subtle">{progressDescription(document)}</Text>}</div>
        {error && <div role="alert" className="border-b px-6 py-3 text-sm text-ui-fg-error">{error}</div>}
        <Drawer.Body className="flex min-h-0 flex-col overflow-hidden p-0 lg:flex-row">
          <details className="shrink-0 border-b lg:hidden"><summary className="cursor-pointer px-4 py-3 text-sm">Document information</summary><div className="max-h-64 overflow-auto"><DocumentInformation document={document} link={link} tagDefinitions={tagDefinitions} preferCompanyOrders={apiBase === "/admin/b2b/documents"}/></div></details>
          <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" aria-label="Document preview">
            {document.status === "ready" && ["pdf", "xlsx", "csv"].includes(document.format) ? <DocumentPreviewPane document={document} apiBase={apiBase}/> : <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 overflow-auto p-6 text-center">
              {active && <Spinner className="animate-spin text-ui-fg-interactive" aria-hidden="true"/>}
              <Text weight="plus">{active ? progressDescription(document) : document.status === "failed" ? "Generation failed" : document.status === "cancelled" ? "Generation cancelled" : document.status === "ready" ? "No preview for this format" : progressDescription(document)}</Text>
              {document.status === "failed" && !active && <><Text size="small" className="max-w-lg text-ui-fg-error">{document.error_message || "The provider could not generate this file. Check the worker logs using the document ID."}</Text><Text size="small" className="font-mono text-ui-fg-subtle">{document.error_code || "UNKNOWN_ERROR"}</Text></>}
              {document.status === "cancelled" && !active && <Text size="small" className="text-ui-fg-subtle">Retry to generate this document again.</Text>}
              {document.status === "ready" && <Text size="small" className="text-ui-fg-subtle">Use Download to open this file.</Text>}
              {active && percentage != null && <div role="progressbar" aria-label="Generation progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percentage} className="documents-progress"><div style={{ width: `${percentage}%` }}/></div>}
            </div>}
          </section>
          <aside aria-label="Document information" className="hidden w-64 shrink-0 overflow-y-auto border-l lg:block"><DocumentInformation document={document} link={link} tagDefinitions={tagDefinitions} preferCompanyOrders={apiBase === "/admin/b2b/documents"}/></aside>
        </Drawer.Body>
        <Drawer.Footer className="shrink-0 justify-end">{actions}</Drawer.Footer>
      </>}
    </Drawer.Content>
  </Drawer></TooltipProvider>;
}
