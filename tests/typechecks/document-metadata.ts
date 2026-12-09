import type { DocumentMetadata, DocumentJobRequest } from "../../src/lib/job-types";
const metadata: DocumentMetadata = { reference: "external-1", nested: { revision: 1, missing: null }, flags: [true, false] };
const request: Pick<DocumentJobRequest<"invoice">, "tags" | "metadata"> = { tags: ["invoice"], metadata };
const omitted: typeof request = {};
const cleared: typeof request = { metadata: null };
// @ts-expect-error Metadata is a top-level JSON object, not an array.
const array: DocumentMetadata = ["not-an-object"];
// @ts-expect-error Generic metadata does not widen the application's declared tag union.
const badTag: typeof request = { tags: ["unknown-tag"] };
void [request, omitted, cleared, array, badTag];
