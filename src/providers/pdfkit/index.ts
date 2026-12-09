import { MedusaError } from "@medusajs/framework/utils";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import type {
  AsyncDocumentProvider,
  DocumentGenerationContext,
} from "../../lib/job-types";
import type { JsonValue } from "../../lib/types";
export interface PdfKitStream extends Readable {
  end(): void;
}
export interface PdfKitProviderOptions<T extends PdfKitStream> {
  id?: string;
  createDocument(context: DocumentGenerationContext): T | Promise<T>;
  templates: Readonly<
    Record<
      string,
      (
        document: T,
        data: JsonValue | undefined,
        context: DocumentGenerationContext,
      ) => void | Promise<void>
    >
  >;
}
export function createPdfKitProvider<T extends PdfKitStream>(
  options: PdfKitProviderOptions<T>,
): AsyncDocumentProvider {
  const template = (input: Record<string, JsonValue>) => {
    const ref = input.templateRef;
    if (typeof ref !== "string" || !Object.hasOwn(options.templates, ref))
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Unknown PDF template registration",
      );
    return options.templates[ref];
  };
  return {
    id: options.id ?? "pdfkit",
    formats: ["pdf"],
    mimeTypes: { pdf: "application/pdf" },
    validate(input) {
      template(input);
    },
    async generate(context) {
      context.signal.throwIfAborted();
      const render = template(context.input);
      const document = await options.createDocument(context);
      const done = pipeline(
        document,
        createWriteStream(context.outputPath, { flags: "wx" }),
        { signal: context.signal },
      );
      // Observe stream errors immediately while an async application template is active.
      void done.catch(() => {});
      try {
        await render(document, context.input.data, context);
        context.signal.throwIfAborted();
        document.end();
        await done;
      } catch (error) {
        document.destroy(
          error instanceof Error ? error : new Error(String(error)),
        );
        await done.catch(() => {});
        throw error;
      }
      return { path: context.outputPath, mime_type: "application/pdf" };
    },
  };
}
