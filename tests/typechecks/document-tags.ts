import { defineDocumentTags, type DocumentTagId } from "../../src/lib/document-tags";
import type { DocumentJobRequest } from "../../src/lib/job-types";
const registered = defineDocumentTags([{ id: "invoice", label: "Invoice" }, { id: "packing-slip", label: "Packing slip" }] as const);
type ApplicationTag = DocumentTagId<typeof registered>;
const tags: NonNullable<DocumentJobRequest<ApplicationTag>["tags"]> = ["invoice", "packing-slip"];
// @ts-expect-error Unknown application tags must fail at compile time.
const invalid: NonNullable<DocumentJobRequest<ApplicationTag>["tags"]> = ["invented-tag"];
void tags;
void invalid;
