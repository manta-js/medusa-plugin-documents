import { MedusaError } from "@medusajs/framework/utils";
import PdfPrinter from "pdfmake";
import type { TDocumentDefinitions } from "pdfmake/interfaces";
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
/** Programmatic table renderer. No network or filesystem paths are accepted in templates. */
export class PdfmakeDocumentProvider implements DocumentGenerationProvider {
  readonly id = "pdfmake";
  readonly formats = ["pdf"] as const;
  async generate(
    template: DocumentTemplate,
    data: Record<string, JsonValue>,
  ): Promise<Buffer> {
    const definition = tableDefinitionSchema.parse(template.definition);
    const rows = rowsFor(data, definition.rows);
    const text = resolveTableText(definition, data);
    if (
      definition.columns.reduce(
        (sum, column) => sum + (column.pdf_width ?? 10),
        0,
      ) >
      524 - definition.columns.length * 9
    )
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Fixed PDF column widths exceed page content width",
      );
    assertImageBudget(definition, rows);
    const imageKeys = new Map<string, string>();
    const images: Record<string, string> = {};
    const imageKey = (value: JsonValue | undefined) => {
      const image = imageData(value);
      let key = imageKeys.get(image.uri);
      if (!key) {
        key = `asset_${imageKeys.size}`;
        imageKeys.set(image.uri, key);
        images[key] = image.uri;
      }
      return key;
    };
    const printer = new PdfPrinter({
      Helvetica: {
        normal: "Helvetica",
        bold: "Helvetica-Bold",
        italics: "Helvetica-Oblique",
        bolditalics: "Helvetica-BoldOblique",
      },
    });
    const document: TDocumentDefinitions = {
      images,
      defaultStyle: { font: "Helvetica", fontSize: 9 },
      pageSize: "A4",
      pageMargins: [35, 40, 35, 45],
      content: [
        ...(definition.brand?.logo
          ? [
              {
                image: imageKey(definition.brand.logo),
                fit: [100, 50] as [number, number],
                margin: [0, 0, 0, 10] as [number, number, number, number],
              },
            ]
          : []),
        ...(definition.brand?.name
          ? [
              {
                text: text.brandName!,
                bold: true,
                margin: [0, 0, 0, 8] as [number, number, number, number],
              },
            ]
          : []),
        {
          text: text.title,
          color: definition.brand?.color ?? "#111827",
          fontSize: 20,
          bold: true,
          margin: [0, 0, 0, 12],
        },
        ...(definition.subtitle
          ? [
              {
                text: text.subtitle!,
                margin: [0, 0, 0, 10] as [number, number, number, number],
              },
            ]
          : []),
        {
          table: {
            headerRows: 1,
            widths: definition.columns.map((column) => column.pdf_width ?? "*"),
            body: [
              definition.columns.map((c) => ({ text: c.label, bold: true })),
              ...rows.map((row) =>
                definition.columns.map((c) =>
                  c.kind === "image"
                    ? {
                        image: imageKey(row[c.key]),
                        fit: [50, 50] as [number, number],
                      }
                    : String(cell(row[c.key])),
                ),
              ),
            ],
          },
        },
        ...(text.summary.length
          ? [
              {
                layout: "noBorders",
                margin: [0, 12, 0, 0] as [number, number, number, number],
                table: {
                  widths: ["*", "40%"],
                  body: text.summary.map((item) => [
                    { text: item.label, alignment: "right" as const },
                    {
                      text: item.value,
                      alignment: "right" as const,
                      bold: true,
                    },
                  ]),
                },
              },
            ]
          : []),
        ...(text.notes
          ? [
              {
                text: text.notes,
                margin: [0, 14, 0, 0] as [number, number, number, number],
              },
            ]
          : []),
      ],
      footer: (current, total) => ({
        text: `${text.footer ?? ""}    ${current} / ${total}`,
        alignment: "center",
        fontSize: 8,
        margin: [25, 10, 25, 0],
      }),
    };
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      const stream = printer.createPdfKitDocument(document);
      stream.on("data", (chunk: Buffer) => chunks.push(chunk));
      stream.on("error", reject);
      stream.on("end", () => resolve(Buffer.concat(chunks)));
      stream.end();
    });
  }
}
export default PdfmakeDocumentProvider;
