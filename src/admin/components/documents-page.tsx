import { documentApiBase } from "../lib/admin-route";
import { LayoutComposer } from "@medusajs/dashboard/components";
import type { DocumentsListWidgetData } from "../../admin-injection-zones";
import { ArrowDownTray, ArrowPath, Spinner, SquareTwoStack, XMark } from "@medusajs/icons";
import {
  Button, Container, DataTable, Heading, IconButton, Select, StatusBadge, Text, Tooltip,
  createDataTableColumnHelper, toast, useDataTable,
} from "@medusajs/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { generationProgress, isDocumentActive, progressDescription, requestedByLabel, statusPresentation } from "../lib/document-display";
import { DocumentReviewDrawer } from "./document-review-drawer";
import type { DocumentRecord, DocumentLink, DocumentTagDefinition } from "../lib/document-record";
import { DocumentTags } from "./document-tags";
import styles from "./documents.css?inline";
import { canCopyDocumentLink } from "../lib/document-link-policy";
import { documentRequest, documentDownload } from "../lib/client";

type Document = DocumentRecord;
const columnHelper = createDataTableColumnHelper<Document>();
const statuses = ["queued", "running", "uploading", "ready", "failed", "cancelled"];
const allTags = "__all_tags__";

function StateBadge({ document }: { document: Document }) {
  const presentation = statusPresentation(document);
  return <StatusBadge color={presentation.color}>{presentation.label}</StatusBadge>;
}
export type DocumentsPageProps = { basePath?: import("../lib/admin-route").DocumentsBasePath };
const DocumentsPage = ({ basePath = "/documents" }: DocumentsPageProps = {}) => {
  const api = documentApiBase(basePath);
  const location = useLocation();
  const navigate = useNavigate();
  const { id: routeDocumentId } = useParams<{ id: string }>();
  const [documents, setDocuments] = useState<Document[]>([]);
  const [count, setCount] = useState(0);
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 });
  const [search, setSearch] = useState(() => typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("q") ?? "");
  const [status, setStatus] = useState("all");
  const [format, setFormat] = useState("all");
  const [visibility, setVisibility] = useState("all");
  const [tag, setTag] = useState(() => typeof window === "undefined" ? allTags : new URLSearchParams(window.location.search).get("tag") || allTags);
  useEffect(() => {
    const followLocation = () => {
      const params = new URLSearchParams(window.location.search);
      setSearch(params.get("q") ?? "");
      setTag(params.get("tag") || allTags);
      // A repeated toast can target the same URL while list filters have changed.
      setStatus("all");
      setFormat("all");
      setVisibility("all");
      setPagination(current => current.pageIndex === 0 ? current : { ...current, pageIndex: 0 });
    };
    followLocation();
    window.addEventListener("popstate", followLocation);
    return () => window.removeEventListener("popstate", followLocation);
  }, [location.search]);
  const [privateLinksEnabled, setPrivateLinksEnabled] = useState<boolean | null>(null);
  useEffect(() => {
    let mounted = true;
    setPrivateLinksEnabled(null);
    void documentRequest<{ capabilities?: { private_download_links?: unknown } }>(`${api}/settings`)
      .then(result => { if (mounted) setPrivateLinksEnabled(result.capabilities?.private_download_links === true); })
      .catch(() => { if (mounted) setPrivateLinksEnabled(null); });
    return () => { mounted = false; };
  }, [api]);
  const [tagDefinitions, setTagDefinitions] = useState<DocumentTagDefinition[]>([]);
  const [tagError, setTagError] = useState("");
  const [loadingTags, setLoadingTags] = useState(true);
  const loadTags = useCallback(async () => {
    setLoadingTags(true);
    try {
      const result = await documentRequest<{ tags: DocumentTagDefinition[] }>(`${api}/tags`);
      setTagDefinitions(result.tags);
      setTagError("");
    } catch (error) {
      setTagError(error instanceof Error ? error.message : "Unable to load document tags.");
    } finally { setLoadingTags(false); }
  }, [api]);
  useEffect(() => { void loadTags(); }, [loadTags]);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<{ id: string; action: "retry" | "cancel" | "download" | "link" } | null>(null);
  const documentsRef = useRef(documents);
  documentsRef.current = documents;
  const [selected, setSelected] = useState<Document | null>(null);
  const [generatedLink, setGeneratedLink] = useState<DocumentLink | null>(null);
  useEffect(() => {
    if (!routeDocumentId) return;
    let active = true;
    setSelected(null);
    setGeneratedLink(null);
    void documentRequest<{ document: Document }>(`${api}/${encodeURIComponent(routeDocumentId)}`)
      .then(result => { if (active) setSelected(result.document); })
      .catch(error => { if (active) setError(error instanceof Error ? error.message : "Unable to load document."); });
    return () => { active = false; };
  }, [routeDocumentId, api]);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const requestId = useRef(0);
  const refreshing = useRef(false);
  useEffect(() => {
    requestId.current++;
    setDocuments([]);
    setCount(0);
    setSelected(null);
    setGeneratedLink(null);
    setBusy(null);
    setActionError("");
  }, [api]);
  const refresh = useCallback(async (background = false) => {
    const request = ++requestId.current;
    refreshing.current = true;
    if (!background) setLoading(true);
    try {
      const params = new URLSearchParams({ limit: String(pagination.pageSize), offset: String(pagination.pageIndex * pagination.pageSize) });
      if (search) params.set("q", search);
      if (status !== "all") params.set("status", status);
      if (format !== "all") params.set("format", format);
      if (visibility !== "all") params.set("access", visibility);
      if (tag !== allTags) params.set("tag", tag);
      const result = await documentRequest<{ documents: Document[]; count: number }>(`${api}?${params}`);
      if (request !== requestId.current) return;
      setError("");
      setDocuments(result.documents);
      setCount(result.count);
      if (pagination.pageIndex > 0 && pagination.pageIndex * pagination.pageSize >= result.count)
        setPagination(p => ({ ...p, pageIndex: Math.max(0, Math.ceil(result.count / p.pageSize) - 1) }));
      const current = selectedRef.current;
      if (current) {
        const visible = result.documents.find(item => item.id === current.id);
        const detail = visible ?? (await documentRequest<{ document: Document }>(`${api}/${encodeURIComponent(current.id)}`)).document;
        if (request === requestId.current && selectedRef.current?.id === current.id) {
          setSelected(detail);
        }
      }
    } catch (e) {
      if (request === requestId.current) setError(e instanceof Error ? e.message : "Unable to load documents.");
    } finally {
      if (request === requestId.current) { setLoading(false); refreshing.current = false; }
    }
  }, [pagination.pageIndex, pagination.pageSize, search, status, format, visibility, tag, api]);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    void refresh();
    let idleTicks = 0;
    const update = () => {
      if (document.visibilityState === "hidden" || refreshing.current) return;
      void refresh(true);
    };
    const timer = setInterval(() => {
      const processing = documentsRef.current.some(isDocumentActive) || isDocumentActive(selectedRef.current ?? { status: "" });
      idleTicks = processing ? 0 : (idleTicks + 1) % 3;
      if (processing || idleTicks === 0) update();
    }, 1000);
    const visible = () => { if (document.visibilityState === "visible") update(); };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("focus", update);
    return () => {
      requestId.current++;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("focus", update);
    };
  }, [refresh]);

  const control = useCallback(async (item: Document, action: "cancel" | "retry") => {
    setBusy({ id: item.id, action });
    setActionError("");
    try {
      const result = await documentRequest<{ document: Document }>(`${api}/${encodeURIComponent(item.id)}/${action}`, "POST", undefined, { documentsBasePath: basePath });
      // Apply the accepted state immediately and fence off reads started before this mutation.
      requestId.current++;
      setDocuments(items => items.map(current => current.id === item.id ? result.document : current));
      if (selectedRef.current?.id === item.id) setSelected(result.document);
      if (action === "retry") {
        toast.success("Generation requested", { description: item.filename, action: { label: "View progress", altText: "View document generation progress", onClick: () => setSelected(result.document) } });
      }
      await refreshRef.current(true);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : `Unable to ${action} document.`);
    } finally { setBusy(null); }
  }, [basePath, api]);

  const download = useCallback(async (item: Document) => {
    setBusy({ id: item.id, action: "download" });
    setActionError("");
    let url: string | undefined;
    try {
      const blob = await documentDownload(`${api}/${encodeURIComponent(item.id)}/download`);
      url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = item.filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Unable to download document.");
    } finally {
      if (url) setTimeout(() => URL.revokeObjectURL(url!), 1000);
      setBusy(null);
    }
  }, [api]);

  const copyLink = useCallback(async (item: Document) => {
    if (!canCopyDocumentLink(item, privateLinksEnabled)) return;
    setBusy({ id: item.id, action: "link" });
    setActionError("");
    try {
      const result = await documentRequest<{ url: string; access: "public" | "private"; expires_at: string | null }>(`${api}/${encodeURIComponent(item.id)}/url`);
      setGeneratedLink({ ...result, document_id: item.id, file_id: item.file_id });
      try {
        await navigator.clipboard.writeText(result.url);
        toast.success(result.access === "public" ? "Public link copied" : "Temporary link copied", {
          description: result.expires_at ? `Expires ${new Date(result.expires_at).toLocaleString()}` : item.filename,
        });
      } catch {
        setSelected(item);
        setActionError("Your browser could not copy the link. Open Document information to copy the address.");
      }
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Unable to obtain a document link.");
    } finally { setBusy(null); }
  }, [privateLinksEnabled, api]);

  const display = useCallback((item: Document): Document => ({
    ...item,
    ...(busy?.id === item.id && (busy.action === "retry" || busy.action === "cancel") ? { pending_action: busy.action } : {}),
  }), [busy]);

  const activity = (item: Document, compact = true) => <Tooltip content={progressDescription(item)}>
    <span role="status" aria-label={`${statusPresentation(item).label} document`} className={`documents-activity inline-flex items-center justify-center gap-2 ${compact ? "h-7 w-7" : "text-sm"} ${statusPresentation(item).color === "blue" ? "text-ui-fg-interactive" : "text-ui-fg-subtle"}`}>
      <Spinner className="animate-spin" aria-hidden="true"/>{!compact && statusPresentation(item).label}
    </span>
  </Tooltip>;

  const actions = useCallback((item: Document) => {
    const view = display(item);
    const processing = isDocumentActive(view);
    const cancelling = !!item.cancel_requested || view.pending_action === "cancel";
    const retrying = view.pending_action === "retry";
    const downloading = busy?.id === item.id && busy.action === "download";
    const linking = busy?.id === item.id && busy.action === "link";
    const linkLabel = item.access === "public" ? "Copy public link" : "Copy temporary link";
    const cancel = <Tooltip content={cancelling ? "Cancelling generation" : "Cancel"}><IconButton size="small" variant="transparent" aria-label={cancelling ? "Cancelling" : "Cancel"} disabled={!!busy || cancelling} onClick={() => void control(item, "cancel")}><XMark/></IconButton></Tooltip>;
    const link = <Tooltip content={linkLabel}><IconButton className="relative" size="small" variant="transparent" aria-label={linkLabel} aria-busy={linking} disabled={!!busy} isLoading={linking} onClick={() => void copyLink(item)}><SquareTwoStack/></IconButton></Tooltip>;
    return <div className="flex flex-nowrap items-center justify-end gap-2" onClick={event => event.stopPropagation()}>
      {processing && cancel}
      {!processing && canCopyDocumentLink(item, privateLinksEnabled) && link}
      {processing && activity(view)}
      {!processing && !retrying && ["failed", "cancelled"].includes(item.status) && <Tooltip content="Retry"><IconButton size="small" variant="transparent" aria-label="Retry" disabled={!!busy} onClick={() => void control(item, "retry")}><ArrowPath/></IconButton></Tooltip>}
      {!processing && item.status === "ready" && <Tooltip content="Download"><IconButton className="relative" size="small" variant="transparent" aria-label="Download" aria-busy={downloading} disabled={!!busy} isLoading={downloading} onClick={() => void download(item)}><ArrowDownTray/></IconButton></Tooltip>}
    </div>;
  }, [busy, control, copyLink, display, download, privateLinksEnabled]);

  const progress = (item: Document) => {
    const percentage = generationProgress(item);
    return percentage == null ? null : <div role="progressbar" aria-label="Generation progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percentage} className="documents-progress"><div style={{ width: `${percentage}%` }}/></div>;
  };

  const columns = useMemo(() => [
    columnHelper.accessor("filename", { header: "File", cell: ({ row }) => <Button size="small" variant="transparent" className="h-auto max-w-full justify-start p-0 text-left font-normal hover:underline" aria-label={`Open ${row.original.filename}`} onClick={event => { event.stopPropagation(); setSelected(row.original); setActionError(""); }}><span className="truncate">{row.original.filename}</span></Button> }),
    columnHelper.accessor("source_ref", { header: "Source", cell: ({ row }) => row.original.source_ref || "No source reference" }),
    columnHelper.accessor("tags", { header: "Tags", cell: ({ row }) => row.original.tags?.length ? <DocumentTags tags={row.original.tags} definitions={tagDefinitions}/> : <span className="text-ui-fg-muted">No tags</span> }),
    columnHelper.accessor("format", { header: "Format", cell: ({ row }) => row.original.format.toUpperCase() }),
    columnHelper.accessor("access", { header: "Visibility", cell: ({ row }) => row.original.access === "public" ? "Public" : row.original.access === "private" ? "Private" : "Not specified" }),
    columnHelper.accessor("status", { header: "Status", cell: ({ row }) => { const item = display(row.original); return <div className="space-y-1 py-2"><StateBadge document={item}/>{isDocumentActive(item) && <Text size="xsmall" className="text-ui-fg-subtle">{progressDescription(item)}</Text>}{progress(item)}</div>; } }),
    columnHelper.accessor("requested_by", { header: "Requested by", cell: ({ row }) => <div className="space-y-1 py-2"><span>{requestedByLabel(row.original)}</span><Text size="xsmall" className="text-ui-fg-subtle">Requested {row.original.requested_at ? new Date(row.original.requested_at).toLocaleString() : "Unknown"}</Text></div> }),
    columnHelper.accessor("created_at", { header: "Created", cell: ({ row }) => <span title={row.original.created_at ? new Date(row.original.created_at).toLocaleString() : undefined}>{row.original.created_at ? new Date(row.original.created_at).toLocaleDateString() : "Not available"}</span> }),
    columnHelper.accessor("id", { id: "actions", header: "Actions", align: "right", truncateTooltip: false, size: 128, minSize: 128, cell: ({ row }) => actions(row.original) }),
  ], [actions, display, tagDefinitions]);

  const table = useDataTable({
    data: documents, columns, getRowId: item => item.id, rowCount: count, isLoading: loading,
    autoResetPageIndex: false,
    onRowClick: (event, row) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (event.target instanceof Element && event.target.closest("button,a,input,select,textarea,[role=button],[role=link]")) return;
      if (window.getSelection()?.toString()) return;
      // Native DataTable passes a table row at runtime; its public callback also permits the original record.
      const item = (row as unknown as { original?: Document }).original ?? row;
      setSelected(item); setActionError("");
    },
    pagination: { state: pagination, onPaginationChange: setPagination },
    search: { state: search, onSearchChange: value => { setSearch(value); setPagination(p => ({ ...p, pageIndex: 0 })); }, debounce: 300 },
  });
  const filtered = !!search || status !== "all" || format !== "all" || visibility !== "all" || tag !== allTags;
  return <>
    <style>{styles}</style>
    <LayoutComposer
      widgetsZonePrefix="documents.list"
      preferredLayoutId="core:single-column"
      data={{ commerceSegment: basePath === "/b2b/documents" ? "company" : "personal", apiBase: api, refreshDocuments: () => refreshRef.current(true) } satisfies DocumentsListWidgetData}
      sections={{ main: <LayoutComposer.Entry id="DocumentsListTable">
    <Container className="divide-y p-0">
      <div className="px-6 py-4"><Heading>Documents</Heading><Text size="small" className="text-ui-fg-subtle">Generated files. Statuses update automatically.</Text></div>
      {(error || actionError) && <div role="alert" className="flex items-center justify-between gap-4 px-6 py-4"><Text size="small" className="text-ui-fg-error">{actionError || error}</Text><Button variant="secondary" size="small" onClick={() => { setActionError(""); if (!actionError) void refresh(); }}>{actionError ? "Dismiss" : "Try again"}</Button></div>}
      {tagError && <div role="alert" className="flex items-center justify-between gap-4 px-6 py-3"><Text size="small" className="text-ui-fg-error">{tagError}</Text><Button size="small" variant="secondary" disabled={loadingTags} onClick={() => void loadTags()}>Reload tags</Button></div>}
      <DataTable instance={table}>
        <DataTable.Toolbar className="flex-wrap gap-3">
          <div className="w-40"><Select value={status} onValueChange={value => { setStatus(value); setPagination(p => ({ ...p, pageIndex: 0 })); }}><Select.Trigger aria-label="Status"><Select.Value/></Select.Trigger><Select.Content><Select.Item value="all">All statuses</Select.Item>{statuses.map(value => <Select.Item key={value} value={value}>{statusPresentation({ status: value }).label}</Select.Item>)}</Select.Content></Select></div>
          <div className="w-32"><Select value={format} onValueChange={value => { setFormat(value); setPagination(p => ({ ...p, pageIndex: 0 })); }}><Select.Trigger aria-label="Format"><Select.Value/></Select.Trigger><Select.Content><Select.Item value="all">All formats</Select.Item>{["pdf", "xlsx", "csv"].map(value => <Select.Item key={value} value={value}>{value.toUpperCase()}</Select.Item>)}</Select.Content></Select></div>
          <div className="w-40"><Select value={visibility} onValueChange={value => { setVisibility(value); setPagination(p => ({ ...p, pageIndex: 0 })); }}><Select.Trigger aria-label="Visibility"><Select.Value/></Select.Trigger><Select.Content><Select.Item value="all">All visibility</Select.Item><Select.Item value="private">Private</Select.Item><Select.Item value="public">Public</Select.Item></Select.Content></Select></div>
          {(loadingTags || tagDefinitions.length > 0 || tag !== allTags) && <div className="w-40"><Select value={tag} onValueChange={value => { setTag(value); setPagination(p => ({ ...p, pageIndex: 0 })); }} disabled={loadingTags}><Select.Trigger aria-label="Tags"><Select.Value/></Select.Trigger><Select.Content><Select.Item value={allTags}>All tags</Select.Item>{tag !== allTags && !tagDefinitions.some(item => item.id === tag) && <Select.Item value={tag}>{tag}</Select.Item>}{tagDefinitions.map(item => <Select.Item key={item.id} value={item.id}>{item.label}</Select.Item>)}</Select.Content></Select></div>}
          {filtered && <Button size="small" variant="transparent" onClick={() => { setSearch(""); setStatus("all"); setFormat("all"); setVisibility("all"); setTag(allTags); setPagination(p => ({ ...p, pageIndex: 0 })); }}>Clear filters</Button>}
          <div className="ml-auto"><DataTable.Search placeholder="Search documents"/></div>
        </DataTable.Toolbar>
        <div className="overflow-x-auto"><DataTable.Table emptyState={{ empty: { heading: filtered ? "No matching documents" : "No documents yet", description: filtered ? "Change the search or filters to find your files." : "Documents generated by your application appear here." }, filtered: { heading: "No matching documents", description: "Change the search or filters to find your files." } }}/></div>
        <div className="documents-pagination"><DataTable.Pagination translations={{ of: "of", results: "documents", pages: "pages", prev: "Previous", next: "Next" }}/></div>
      </DataTable>
    </Container>
      </LayoutComposer.Entry> }}
    />
    <DocumentReviewDrawer apiBase={api} document={selected ? display(selected) : null} actions={selected && actions(selected)} link={generatedLink?.access === "private" && privateLinksEnabled !== true ? null : generatedLink} error={actionError} tagDefinitions={tagDefinitions} onClose={() => { setSelected(null); setActionError(""); if (routeDocumentId) navigate({ pathname: basePath, search: location.search, hash: location.hash }, { replace: true }); }}/>

  </>;
};
export default DocumentsPage;
