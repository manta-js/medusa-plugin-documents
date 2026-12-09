import { describeTemplate, templateCatalogMetadata, type TemplateMetadataRegistry } from "../../lib/template-catalog";
export type { TemplateMetadata, TemplateMetadataRegistry, DocumentTemplateDescriptor } from "../../lib/template-catalog";
import { MedusaError } from "@medusajs/framework/utils";
import { spawn } from "node:child_process";
import { isAbsolute } from "node:path";
import { createRequire } from "node:module";
import type {
  AsyncDocumentProvider,
  DocumentJobProgress,
} from "../../lib/job-types";
/** Module paths are trusted server configuration, never selected from request data. */
export interface ReactPdfTemplateRegistration {
  modulePath: string;
  exportName?: string;
  /** Internal template declaration export; the child invokes its layout. */
  declarationLayout?: boolean;
  /** Defaults lazily to the renderer shipped with the Documents package. */
  rendererModulePath?: string;
}
export interface ReactPdfProviderOptions {
  templateMetadata?: TemplateMetadataRegistry;
  id?: string;
  templates: Readonly<
    Record<
      string,
      | ReactPdfTemplateRegistration
      | Readonly<Record<string, ReactPdfTemplateRegistration>>
    >
  >;
  maxOldSpaceSizeMb?: number;
}
const renderer = `
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
let raw='';for await(const chunk of process.stdin)raw+=chunk;
const config=JSON.parse(raw);
const template=/\.tsx?$/.test(config.modulePath)?createRequire(config.modulePath)(config.modulePath):await import(pathToFileURL(config.modulePath).href);
const renderer=await import(pathToFileURL(config.rendererModulePath).href);
const name=config.exportName||'default';
const exported=template[name];
const commonJs=template.default;
const fallback=commonJs!=null&&Object.hasOwn(commonJs,name)?commonJs[name]:undefined;
const selected=config.declarationLayout?(exported?.__document_template==='manta-document-template-v1'?exported:fallback):(typeof exported==='function'?exported:fallback);
const render=config.declarationLayout?selected?.layout:selected;
if(typeof render!=='function')throw new Error('Template export must be a function');
// One in-flight message and one coalesced pending value. Unawaited calls share the
// pending promise instead of allocating an unbounded IPC/SQL queue.
let nextId=0,current,pending,latest=Promise.resolve(),failure;
function deferred(progress){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});void promise.catch(()=>{});return {id:++nextId,progress,promise,resolve,reject};}
function fail(error){if(failure)return;failure=error;current?.reject(error);pending?.reject(error);current=undefined;pending=undefined;}
function transmit(item){try{process.send({type:'progress',id:item.id,progress:item.progress},error=>{if(error)fail(error);});}catch(error){fail(error);}}
function reportProgress(progress){
 if(failure){const rejected=Promise.reject(failure);void rejected.catch(()=>{});return rejected;}
 if(!current){current=deferred(progress);latest=current.promise;transmit(current);return latest;}
 if(!pending)pending=deferred(progress);else pending.progress=progress;
 latest=pending.promise;return latest;
}
function acknowledge(message){
 if(message?.type!=='progress_ack'||!current||message.id!==current.id)return;
 const acknowledged=current;current=pending;pending=undefined;
 if(current)transmit(current);
 acknowledged.resolve();
}
process.on('message',acknowledge);
process.once('disconnect',()=>{if(current||pending)fail(new Error('Renderer parent disconnected'));});
const element=await render(config.data,{reportProgress});
await latest;
const stream=await renderer.renderToStream(element);
await pipeline(stream,createWriteStream(config.outputPath,{flags:'wx'}));
await latest;
process.off('message',acknowledge);
process.disconnect();
`;
export function createReactPdfProvider(
  options: ReactPdfProviderOptions,
): AsyncDocumentProvider {
  // Server-owned registrations stay stable for this provider instance.
  const templates = structuredClone(options.templates);
  const registration = (input: Record<string, unknown>) => {
    const ref = input.templateRef;
    if (typeof ref !== "string" || !Object.hasOwn(templates, ref))
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Unknown React PDF template registration",
      );
    const registered = templates[ref];
    let value: ReactPdfTemplateRegistration;
    if (typeof registered.modulePath === "string") {
      value = registered as ReactPdfTemplateRegistration;
    } else {
      const revision = input.templateVersion;
      if (typeof revision !== "string" || !Object.hasOwn(registered, revision))
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          "Unknown React PDF template revision",
        );
      value = (
        registered as Readonly<Record<string, ReactPdfTemplateRegistration>>
      )[revision];
    }
    if (!isAbsolute(value.modulePath) || (value.rendererModulePath !== undefined && !isAbsolute(value.rendererModulePath)))
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "React PDF module registrations require absolute paths",
      );
    return value;
  };
  const metadata = templateCatalogMetadata(options.templateMetadata);
  const catalogEntries = () => Object.entries(templates).flatMap<{ ref: string; version: string | undefined }>(([ref, value]) => typeof value.modulePath === "string" ? [{ ref, version: undefined }] : Object.keys(value).map(version => ({ ref, version })));
  return {
    id: options.id ?? "react-pdf",
    templating: {
      engine: "@react-pdf/renderer",
      format: "react-pdf-component",
      documentation: "https://react-pdf.org/",
    },
    formats: ["pdf"],

    listTemplates() { return catalogEntries().map(({ ref, version }) => describeTemplate(ref, version, metadata(ref, version))); },
    getTemplatePreviewInput(ref: string, version?: string, mode: "example" | "structure" = "example") {
      if (!catalogEntries().some(entry => entry.ref === ref && entry.version === version)) return undefined;
      const data = metadata(ref, version)[mode === "structure" ? "structureData" : "exampleData"];
      return data === undefined ? undefined : { templateRef: ref, ...(version === undefined ? {} : { templateVersion: version }), data };
    },
    mimeTypes: { pdf: "application/pdf" },
    validate(input) {
      registration(input);
    },
    async generate(context) {
      context.signal.throwIfAborted();
      const selected = registration(context.input);
      const rendererModulePath = selected.rendererModulePath ?? createRequire(__filename).resolve("@react-pdf/renderer");
      const limit = options.maxOldSpaceSizeMb ?? 512;
      if (!Number.isSafeInteger(limit) || limit < 32)
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          "Invalid renderer heap limit",
        );
      const child = spawn(
        process.execPath,
        [
          `--max-old-space-size=${limit}`,
          ...(/\.tsx?$/.test(selected.modulePath) ? ["--require", createRequire(__filename).resolve("ts-node/register/transpile-only")] : []),
          "--input-type=module",
          "--eval",
          renderer,
        ],
        {
          stdio: ["pipe", "ignore", "pipe", "ipc"],
          env: { ...process.env, NODE_OPTIONS: "" },
        },
      );
      let diagnostic = "";
      child.stderr!.on("data", (chunk) => {
        diagnostic = (diagnostic + String(chunk)).slice(-4096);
      });
      let progressError: unknown;
      let progressBusy = false;
      let stopped = false;
      const onProgress = (message: unknown) => {
        if (
          stopped ||
          context.signal.aborted ||
          !message ||
          typeof message !== "object"
        )
          return;
        const event = message as {
          type?: string;
          id?: number;
          progress?: DocumentJobProgress;
        };
        if (event.type !== "progress") return;
        if (
          progressBusy ||
          !Number.isSafeInteger(event.id) ||
          !event.progress
        ) {
          progressError = new Error(
            "Invalid concurrent React PDF progress protocol",
          );
          child.kill("SIGKILL");
          return;
        }
        progressBusy = true;
        // The child cannot send another update until this durable callback is acknowledged.
        void Promise.resolve()
          .then(async () => {
            if (stopped || context.signal.aborted) return;
            await context.reportProgress(event.progress!);
            if (stopped || context.signal.aborted) return;
            progressBusy = false;
            if (child.connected)
              child.send({ type: "progress_ack", id: event.id }, () => {});
          })
          .catch((error) => {
            if (!stopped && !context.signal.aborted) {
              progressError = error;
              child.kill("SIGKILL");
            }
          });
      };
      child.on("message", onProgress);
      const abort = () => {
        stopped = true;
        child.kill("SIGKILL");
      };
      context.signal.addEventListener("abort", abort, { once: true });
      try {
        await new Promise<void>((resolve, reject) => {
          child.once("error", reject);
          child.once("close", (code, signal) => {
            stopped = true;
            if (context.signal.aborted)
              reject(
                context.signal.reason ??
                  new Error("Document generation cancelled"),
              );
            else if (progressError) reject(progressError);
            else if (code !== 0)
              reject(
                new Error(
                  `React PDF renderer failed (${code ?? signal}): ${diagnostic}`,
                ),
              );
            else if (progressBusy)
              reject(
                new Error("React PDF renderer exited with pending progress"),
              );
            else resolve();
          });
          child.stdin!.on("error", () => {});
          child.stdin!.end(
            JSON.stringify({
              ...selected,
              rendererModulePath,
              data: context.input.data,
              outputPath: context.outputPath,
            }),
          );
          if (context.signal.aborted) abort();
        });
        context.signal.throwIfAborted();
      } finally {
        stopped = true;
        child.off("message", onProgress);
        context.signal.removeEventListener("abort", abort);
      }
      return { path: context.outputPath, mime_type: "application/pdf" };
    },
  };
}
