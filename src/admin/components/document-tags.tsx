import { Badge } from "@medusajs/ui";
import type { DocumentTagDefinition } from "../lib/document-record";

/** Old keys remain readable even when a registration has since been retired. */
export function DocumentTags({ tags, definitions = [] }: {
  tags?: readonly string[];
  definitions?: readonly DocumentTagDefinition[];
}) {
  if (!tags?.length) return null;
  const labels = new Map(definitions.map(tag => [tag.id, tag.label]));
  return <span aria-label="Document tags" className="inline-flex max-w-full flex-wrap gap-1">
    {[...new Set(tags)].map(id => <Badge key={id} color="grey" size="2xsmall" className="max-w-full break-words [overflow-wrap:anywhere]">{labels.get(id) ?? id}</Badge>)}
  </span>;
}
