import { defineRouteConfig } from "@medusajs/admin-sdk";
import { DocumentText } from "@medusajs/icons";
import { Container, Heading, Text, Table, Button } from "@medusajs/ui";
import { useEffect, useState, useCallback, useRef } from "react";
type Document = {
  id: string;
  filename: string;
  status: string;
  format: string;
  source_ref: string;
  created_at: string;
  progress?: { completed: number; total?: number; phase?: string };
};
const DocumentsPage = () => {
  const requestId = useRef(0);
  const [documents, setDocuments] = useState<Document[]>([]);
  const [legacy, setLegacy] = useState(false);
  const [offset, setOffset] = useState(0);
  const [count, setCount] = useState(0);
  const limit = 25;
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    const currentRequest = ++requestId.current;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(
        `/admin/manta/documents?limit=${limit}&offset=${offset}&legacy=${legacy}`,
        {
          credentials: "include",
        },
      );
      if (!response.ok) throw new Error("Unable to load documents");
      const result = await response.json();
      if (currentRequest !== requestId.current) return;
      setDocuments(result.documents);
      setCount(result.count);
    } catch (e) {
      if (currentRequest === requestId.current)
        setError(e instanceof Error ? e.message : "Unable to load documents");
    } finally {
      if (currentRequest === requestId.current) setLoading(false);
    }
  }, [offset, legacy]);
  useEffect(() => {
    void refresh();
    return () => {
      requestId.current++;
    };
  }, [refresh]);
  const hasActiveJobs = documents.some((d) =>
    ["queued", "running", "uploading"].includes(d.status),
  );
  useEffect(() => {
    if (!hasActiveJobs) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      await refresh();
      if (!stopped) timer = setTimeout(() => void poll(), 2000);
    };
    timer = setTimeout(() => void poll(), 2000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [hasActiveJobs, refresh]);
  const control = async (id: string, action: "cancel" | "retry") => {
    try {
      const response = await fetch(
        `/admin/manta/documents/${encodeURIComponent(id)}/${action}`,
        { method: "POST", credentials: "include" },
      );
      if (!response.ok) throw new Error(`Unable to ${action} document`);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to update document");
    }
  };
  return (
    <Container>
      <div className="flex items-center justify-between">
        <div>
          <Heading>Documents</Heading>
          <Text size="small" className="text-ui-fg-subtle">
            Generated files and their source references
          </Text>
        </div>
        <Button
          variant="secondary"
          onClick={() => void refresh()}
          isLoading={loading}
        >
          Refresh
        </Button>
      </div>
      <Button
        variant="secondary"
        onClick={() => {
          setLegacy(!legacy);
          setOffset(0);
        }}
      >
        {legacy ? "Current jobs" : "Legacy documents"}
      </Button>
      {error && <Text role="alert">{error}</Text>}
      {!loading && !error && documents.length === 0 && (
        <Text className="py-6">No documents generated yet.</Text>
      )}
      <Table>
        <Table.Header>
          <Table.Row>
            <Table.HeaderCell>File</Table.HeaderCell>
            <Table.HeaderCell>Source</Table.HeaderCell>
            <Table.HeaderCell>Format</Table.HeaderCell>
            <Table.HeaderCell>Status</Table.HeaderCell>
            <Table.HeaderCell>Download</Table.HeaderCell>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {documents.map((document) => (
            <Table.Row key={document.id}>
              <Table.Cell>{document.filename}</Table.Cell>
              <Table.Cell>{document.source_ref}</Table.Cell>
              <Table.Cell>{document.format.toUpperCase()}</Table.Cell>
              <Table.Cell>
                {document.status}
                {document.progress &&
                  ` · ${document.progress.completed}${document.progress.total === undefined ? "" : `/${document.progress.total}`}`}
              </Table.Cell>
              <Table.Cell>
                {!legacy &&
                  ["queued", "running", "uploading"].includes(
                    document.status,
                  ) && (
                    <Button
                      variant="secondary"
                      onClick={() => void control(document.id, "cancel")}
                    >
                      Cancel
                    </Button>
                  )}
                {!legacy &&
                  ["failed", "cancelled"].includes(document.status) && (
                    <Button
                      variant="secondary"
                      onClick={() => void control(document.id, "retry")}
                    >
                      Retry
                    </Button>
                  )}
                {document.status === "ready" && (
                  <a
                    className="text-ui-fg-interactive"
                    href={`/admin/manta/documents/${encodeURIComponent(document.id)}/download`}
                  >
                    Download
                  </a>
                )}
              </Table.Cell>
            </Table.Row>
          ))}
        </Table.Body>
      </Table>
      <div className="flex items-center justify-between pt-4">
        <Text size="small">{count} documents</Text>
        <div className="flex gap-x-2">
          <Button
            variant="secondary"
            disabled={loading || offset === 0}
            onClick={() => setOffset(Math.max(0, offset - limit))}
          >
            Previous
          </Button>
          <Button
            variant="secondary"
            disabled={loading || offset + limit >= count}
            onClick={() => setOffset(offset + limit)}
          >
            Next
          </Button>
        </div>
      </div>
    </Container>
  );
};
export default DocumentsPage;
export const config = defineRouteConfig({
  label: "Documents",
  icon: DocumentText,
});
