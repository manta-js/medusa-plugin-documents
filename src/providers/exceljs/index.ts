import ExcelJS from "exceljs";
import type {
  DocumentGenerationProvider,
  DocumentTemplate,
  JsonValue,
} from "../../lib/types";
import {
  tableDefinitionSchema,
  rowsFor,
  cell,
  imageData,
  assertImageBudget,
  resolveTableText,
} from "../shared";
export class ExceljsDocumentProvider implements DocumentGenerationProvider {
  readonly id = "exceljs";
  readonly formats = ["xlsx"] as const;
  async generate(
    template: DocumentTemplate,
    data: Record<string, JsonValue>,
  ): Promise<Buffer> {
    const definition = tableDefinitionSchema.parse(template.definition);
    const rows = rowsFor(data, definition.rows);
    const text = resolveTableText(definition, data);
    assertImageBudget(definition, rows);
    const book = new ExcelJS.Workbook();
    const images = new Map<string, number>();
    book.title = text.title;
    const sheet = book.addWorksheet("Documents");
    sheet.columns = definition.columns.map((column) => ({
      header: column.label,
      key: column.key,
      width: column.width ?? 22,
    }));
    sheet.getRow(1).font = { bold: true };
    for (const row of rows) {
      const added = sheet.addRow(
        definition.columns.map((column) =>
          column.kind === "image" ? "" : cell(row[column.key]),
        ),
      );
      definition.columns.forEach((column, index) => {
        if (column.kind !== "image") return;
        const image = imageData(row[column.key]);
        let imageId = images.get(image.uri);
        if (imageId === undefined) {
          imageId = book.addImage({
            base64: image.base64,
            extension: image.extension,
          });
          images.set(image.uri, imageId);
        }
        added.height = 45;
        sheet.addImage(imageId, {
          tl: { col: index, row: added.number - 1 },
          ext: { width: 50, height: 50 },
        });
      });
    }
    if (text.summary.length || text.notes) sheet.addRow([]);
    for (const item of text.summary) {
      const summary = sheet.addRow([item.label, item.value]);
      summary.font = { bold: true };
    }
    if (text.notes) {
      const note = sheet.addRow([text.notes]);
      sheet.mergeCells(
        note.number,
        1,
        note.number,
        Math.max(1, definition.columns.length),
      );
      note.alignment = { wrapText: true };
    }
    const headerText = [text.brandName, text.title, text.subtitle]
      .filter(Boolean)
      .join("\n")
      .replace(/&/g, "&&");
    sheet.headerFooter.oddHeader = headerText;
    sheet.headerFooter.oddFooter = (text.footer ?? "").replace(/&/g, "&&");
    sheet.views = [{ state: "frozen", ySplit: 1 }];
    return Buffer.from(await book.xlsx.writeBuffer());
  }
}
export default ExceljsDocumentProvider;
