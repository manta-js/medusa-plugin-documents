import assert from "node:assert/strict";
import test from "node:test";
import { defineDocumentTemplate, documentJobRequest } from "../src/lib/document-template";

test("template and data form a JSON-only durable request with declaration defaults", () => {
  const invoice = defineDocumentTemplate({ id: "invoice", engine: "pdfmake", format: "pdf", tags: [{ id: "invoice", label: "Invoice" }], layout: data => ({ content: [String(data.title)] }) });
  const request = documentJobRequest(invoice, { data: { title: "Hello" }, owner_scope: "merchant:one", idempotency_key: "one" });
  assert.equal(request.filename, "invoice.pdf");
  assert.deepEqual(request.tags, ["invoice"]);
  assert.equal(request.input.templateVersion, "1");
  assert.equal(JSON.stringify(request).includes("function"), false);
  assert.deepEqual(JSON.parse(JSON.stringify(request)), request);
  assert.deepEqual(documentJobRequest(invoice, { data: {}, tags: [], owner_scope: "merchant:one", idempotency_key: "two" }).tags, []);
});
test("invalid engines and declaration metadata are rejected clearly", () => {
  assert.throws(() => defineDocumentTemplate({ id: "bad", engine: "unknown" as never, format: "pdf", layout: {} as never }), /engine/i);
  assert.throws(() => defineDocumentTemplate({ id: "bad", engine: "pdfmake", format: "csv", layout: () => ({content: []}) }), /format/i);
});

import { mkdtemp, mkdir, writeFile, rm, readFile, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DocumentTemplateRuntime } from "../src/lib/template-runtime";
import type { DocumentGenerationContext } from "../src/lib/job-types";

async function project(source: string) {
  const root = await mkdtemp(join(tmpdir(), "document-templates-"));
  await mkdir(join(root, "src/documents"), { recursive: true });
  await writeFile(join(root, "src/documents/templates.cjs"), source);
  return root;
}
const base = `__document_template:'manta-document-template-v1',version:'1',format:'pdf'`;
test("independent runtimes discover immutable revisions, detect drift and reject duplicates", async () => {
  const root = await project(`exports.invoice={${base},id:'invoice',engine:'pdfmake',tags:[{id:'invoice',label:'Invoice'}],layout:data=>({content:[String(data.title)]})};`);
  try {
    const api = new DocumentTemplateRuntime(root);
    const worker = new DocumentTemplateRuntime(root);
    const [apiList, workerList] = await Promise.all([api.provider.listTemplates!(), worker.provider.listTemplates!()]);
    assert.deepEqual(apiList, workerList);
    assert.equal(apiList.length, 1);
    assert.deepEqual(worker.tags([]), [{ id: "invoice", label: "Invoice" }]);
    assert.throws(() => worker.tags([{id:"invoice",label:"Other"}]), /Conflicting document tag/);
    await assert.rejects(worker.provider.validate!({templateRef:"invoice",templateVersion:"2",templateFingerprint:"x",data:{}}), /unavailable/);
    await assert.rejects(worker.provider.validate!({templateRef:"invoice",templateVersion:"1",templateFingerprint:"x",data:{}}), /differs/);
    await writeFile(join(root,"src/documents/duplicate.cjs"), `exports.invoice={${base},id:'invoice',engine:'pdfmake',layout:data=>({content:[]})};`);
    await assert.rejects(new DocumentTemplateRuntime(root).load(), /Duplicate document template invoice@1/);
  } finally { await rm(root,{recursive:true,force:true}); }
});
test("all four native engines coexist and produce PDF, XLSX and CSV artifacts", async () => {
  const react = resolve("node_modules/react");
  const root = await project(`
exports.invoice={${base},id:'invoice',engine:'pdfmake',layout:data=>({content:[String(data.title)]})};
exports.catalogue={${base},id:'catalogue',engine:'react-pdf',layout:data=>{const {createElement:h}=require(${JSON.stringify(react)});return h('DOCUMENT',null,h('PAGE',null,h('TEXT',null,String(data.title))))}};
exports.form={${base},id:'form',engine:'pdfme',layout:{basePdf:{width:210,height:297,padding:[10,10,10,10]},schemas:[[{name:'title',type:'text',position:{x:10,y:10},width:100,height:10,fontSize:12}]]}};
exports.workbook={__document_template:'manta-document-template-v1',version:'1',format:'xlsx',id:'workbook',engine:'excel',layout:{sheets:[{name:'Rows',source:'rows',columns:[{key:'name',header:'Name'}]}]}};
exports.csv={...exports.workbook,id:'csv',format:'csv'};
`);
  try {
    const runtime = new DocumentTemplateRuntime(root);
    await runtime.load();
    const declarations = (await import("node:module")).createRequire(__filename)(join(root,"src/documents/templates.cjs"));
    for (const [id, declaration] of Object.entries(declarations)) {
      const template = declaration as Parameters<typeof documentJobRequest>[0];
      const request = documentJobRequest(template, {data:id === 'workbook' || id === 'csv' ? {rows:[{name:'Hello'}]} : {title:'Hello'},owner_scope:'merchant:x',idempotency_key:id});
      const outputPath = join(root,`${id}.${template.format}`);
      await runtime.provider.validate!(request.input);
      await runtime.provider.generate({input:request.input,format:template.format,outputPath,signal:new AbortController().signal,reportProgress:async()=>{}} as DocumentGenerationContext);
      const output = await readFile(outputPath);
      assert.ok(output.length > 10);
      if(template.format === 'pdf') assert.equal(output.subarray(0,4).toString(),'%PDF');
      if(template.format === 'xlsx') assert.equal(output.subarray(0,2).toString(),'PK');
      if(template.format === 'csv') assert.match(output.toString(),/Name\r?\nHello/);
    }
  } finally { await rm(root,{recursive:true,force:true}); }
});

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { submitDocumentJob } from "../src/async";
import { createRequire } from "node:module";

test("server submission uses imported template and a fresh worker resolves JSON without shared memory", async () => {
  const root = await project(`exports.rows={__document_template:'manta-document-template-v1',id:'rows',version:'1',engine:'excel',format:'csv',tags:[{id:'export',label:'Export'}],layout:{sheets:[{name:'Rows',source:'rows',columns:[{key:'name',header:'Name'}]}]}};`);
  try {
    const template = createRequire(__filename)(join(root, "src/documents/templates.cjs")).rows;
    const runtime = new DocumentTemplateRuntime(root);
    let admitted: any;
    const service = {
      ensureDocumentTemplates: () => runtime.load(),
      get tagDefinitions() { return runtime.tags([]); },
      jobProviders: new Map([[runtime.provider.id, runtime.provider]]),
      privateStorageVerified: true,
      admitDocumentJob: async (request: unknown) => { admitted = request; return { ...request as object, id: "job", status: "queued" }; },
      prepareDocumentJobDispatch: async () => null,
    };
    await submitDocumentJob({resolve:()=>service} as never, {template,data:{rows:[{name:"Fresh worker"}]},owner_scope:"merchant:one",idempotency_key:"fresh"});
    const accepted = admitted;
    await assert.rejects(submitDocumentJob({resolve:()=>service} as never, {...documentJobRequest(template,{data:{rows:[]},owner_scope:"merchant:one",idempotency_key:"wrong-format"}),format:"pdf",filename:"wrong.pdf"}), /format mismatch/);
    assert.equal(admitted, accepted, "wrong format must be rejected before persistence");
    assert.deepEqual(admitted.tags, ["export"]);
    assert.equal(admitted.access,"private");
    const script = `
const {DocumentTemplateRuntime}=require(${JSON.stringify(resolve("src/lib/template-runtime.ts"))});
const runtime=new DocumentTemplateRuntime(${JSON.stringify(root)});
const input=${JSON.stringify(admitted.input)};
(async()=>{await runtime.load();await runtime.provider.validate(input);await runtime.provider.generate({input,format:'csv',outputPath:${JSON.stringify(join(root,"fresh.csv"))},signal:new AbortController().signal,reportProgress:async()=>{}})})().catch(error=>{console.error(error);process.exitCode=1});`;
    await promisify(execFile)(process.execPath,["--import","tsx","--eval",script],{cwd:process.cwd()});
    assert.match(await readFile(join(root,"fresh.csv"),"utf8"), /Fresh worker/);
    assert.doesNotMatch(JSON.stringify(admitted), /layout|callback|modulePath|src\/documents/);
  } finally { await rm(root,{recursive:true,force:true}); }
});
test("custom engines extend formats without a configuration provider list", async () => {
  const root = await project(`exports.text={__document_template:'manta-document-template-v1',id:'text',version:'1',format:'txt',layout:{prefix:'Layout: '},engine:{id:'text-engine',formats:['txt'],mimeTypes:{txt:'text/plain'},validate(input,format,layout){if(format!=='txt'||input.title!=='Custom engine'||layout.prefix!=='Layout: ')throw new Error('Custom validation requires data and declared format')},async generate(context){await require('node:fs/promises').writeFile(context.outputPath,context.template.prefix+context.input.title);return {path:context.outputPath,mime_type:'text/plain'}}}};`);
  try {
    const runtime = new DocumentTemplateRuntime(root);
    await runtime.load();
    assert.ok(runtime.provider.formats.includes("txt"));
    assert.equal(runtime.provider.mimeTypes.txt,"text/plain");
    const template = createRequire(__filename)(join(root,"src/documents/templates.cjs")).text;
    const request = documentJobRequest(template,{data:{title:"Custom engine"},owner_scope:"merchant:one",idempotency_key:"custom"});
    await runtime.provider.validate!(request.input, "txt");
    await runtime.provider.generate({input:request.input,format:"txt",outputPath:join(root,"custom.txt"),signal:new AbortController().signal} as DocumentGenerationContext);
    assert.equal(await readFile(join(root,"custom.txt"),"utf8"),"Layout: Custom engine");
  } finally { await rm(root,{recursive:true,force:true}); }
});

test("isolated React child reads a default TSX declaration through the development transpiler", async () => {
  const root = await mkdtemp(join(tmpdir(), "document-template-tsx-"));
  try {
    await symlink(resolve("node_modules"), join(root,"node_modules"));
    const modulePath = join(root,"template.tsx");
    const rendererModulePath = join(root,"renderer.mjs");
    await writeFile(modulePath, `export default { __document_template:'manta-document-template-v1', layout: (data: {title:string}) => <span>{data.title}</span> };`);
    await writeFile(rendererModulePath, `import {Readable} from 'node:stream';export async function renderToStream(value){return Readable.from(['%PDF-'+value.props.children]);}`);
    const { createReactPdfProvider } = await import("../src/providers/react-pdf");
    const provider = createReactPdfProvider({templates:{example:{"1":{modulePath,rendererModulePath,declarationLayout:true}}}});
    const outputPath = join(root,"example.pdf");
    await provider.generate({input:{templateRef:"example",templateVersion:"1",data:{title:"Development"}},format:"pdf",outputPath,signal:new AbortController().signal,reportProgress:async()=>{}} as DocumentGenerationContext);
    assert.equal(await readFile(outputPath,"utf8"),"%PDF-Development");
  } finally { await rm(root,{recursive:true,force:true}); }
});


test("compiled templates take precedence and test files are never imported", async () => {
  const root = await project("throw new Error('Source should not load when build exists');");
  try {
    const directory = join(root,".medusa/server/src/documents");
    await mkdir(join(directory,"__tests__"),{recursive:true});
    await writeFile(join(directory,"example.cjs"), `exports.default={${base},id:'compiled',engine:'pdfmake',layout:data=>({content:[]})};`);
    for (const file of ["example.test.cjs","example.spec.cjs","__tests__/unexpected.cjs"]) await writeFile(join(directory,file),"throw new Error('Test source must not load');");
    const runtime = new DocumentTemplateRuntime(root, true);
    const entries = await runtime.provider.listTemplates!();
    assert.equal(entries.length,1);
    assert.equal(entries[0].template_ref,"compiled");
    assert.equal(entries[0].engine,"pdfmake");
    const worker = new DocumentTemplateRuntime(join(root,".medusa/server"));
    assert.deepEqual(await worker.provider.listTemplates!(),entries);
  } finally { await rm(root,{recursive:true,force:true}); }
});


test("workflow request preparation rejects executable or oversized data and snapshots valid JSON", () => {
  const template = defineDocumentTemplate({id:"safe",engine:"pdfmake",format:"pdf",layout:()=>({content:[]})});
  const options = {owner_scope:"merchant:one",idempotency_key:"safe"};
  const cyclic: any = {}; cyclic.self = cyclic;
  let accessed = false;
  const getter = {get secret(){ accessed = true; return "secret"; }};
  for (const data of [{callback:()=>{}},{number:1n},cyclic,{items:["x".repeat(600000),"x".repeat(600000)]},getter]) assert.throws(()=>documentJobRequest(template,{...options,data:data as never}));
  assert.equal(accessed,false);
  const data = {nested:{title:"Original"}};
  const request = documentJobRequest(template,{...options,data});
  data.nested.title = "Changed";
  assert.deepEqual(request.input.data,{nested:{title:"Original"}});
});


test("development source templates are selected ahead of stale compiled output", async () => {
  const root = await project(`exports.live={${base},id:'live',engine:'pdfmake',layout:data=>({content:[]})};`);
  try {
    await mkdir(join(root,".medusa/server/src/documents"),{recursive:true});
    await writeFile(join(root,".medusa/server/src/documents/stale.cjs"),"throw new Error('Stale compiled template must not load in development');");
    const runtime = new DocumentTemplateRuntime(root, false);
    assert.equal((await runtime.provider.listTemplates!())[0].template_ref,"live");
  } finally { await rm(root,{recursive:true,force:true}); }
});
test("render fingerprints tolerate editorial metadata and label edits while detecting layout changes", () => {
  const original = defineDocumentTemplate({id:"invoice",engine:"pdfmake",format:"pdf",tags:[{id:"invoice",label:"Invoice"}],metadata:{name:"Original"},layout:()=>({content:["Original"]})});
  const edited = defineDocumentTemplate({...original,tags:[{id:"invoice",label:"Facture"}],metadata:{name:"Edited",description:"New text"}});
  const changedLayout = defineDocumentTemplate({...original,layout:()=>({content:["Changed"]})});
  const options = {data:{},owner_scope:"merchant:one",idempotency_key:"fingerprint"};
  assert.equal(documentJobRequest(original,options).input.templateFingerprint,documentJobRequest(edited,options).input.templateFingerprint);
  assert.notEqual(documentJobRequest(original,options).input.templateFingerprint,documentJobRequest(changedLayout,options).input.templateFingerprint);
});
test("legacy provider submission does not load unrelated template files", async () => {
  let admitted = false;
  const legacy = {id:"legacy",formats:["csv"],mimeTypes:{csv:"text/csv"},generate:async()=>({path:"unused",mime_type:"text/csv"})};
  const service = {ensureDocumentTemplates:async()=>{throw new Error("Unrelated template discovery");},tagDefinitions:[],jobProviders:new Map([["legacy",legacy]]),privateStorageVerified:true,admitDocumentJob:async(request:unknown)=>{admitted=true;return {...request as object,id:"legacy-job",status:"queued"};},prepareDocumentJobDispatch:async()=>null};
  await submitDocumentJob({resolve:()=>service} as never,{provider_id:"legacy",format:"csv",filename:"legacy.csv",input:{rows:[]},owner_scope:"merchant:one",idempotency_key:"legacy"});
  assert.equal(admitted,true);
});
