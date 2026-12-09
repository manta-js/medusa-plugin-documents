import type {
  DocumentGenerationProvider,
  DocumentTemplate,
  JsonValue,
} from "../../lib/types";
import { tableDefinitionSchema, rowsFor, cell } from "../shared";
/** Spreadsheet formula injection is neutralized for untrusted textual cells. */
export class CsvDocumentProvider implements DocumentGenerationProvider {
  readonly id = "csv";
  readonly formats = ["csv"] as const;
  async generate(
    template: DocumentTemplate,
    data: Record<string, JsonValue>,
  ): Promise<Buffer> {
    const definition = tableDefinitionSchema.parse(template.definition);
    const escape = (value: string | number | boolean) => {
      let text = String(value);
      if (typeof value === "string" && /^[\s]*[=+@-]/.test(text))
        text = "'" + text;
      return `"${text.replace(/"/g, '""')}"`;
    };
    return Buffer.from(
      [
        definition.columns.map((column) => escape(column.label)).join(","),
        ...rowsFor(data, definition.rows).map((row) =>
          definition.columns
            .map((column) => escape(cell(row[column.key])))
            .join(","),
        ),
      ].join("\r\n") + "\r\n",
      "utf8",
    );
  }
}
export default CsvDocumentProvider;
