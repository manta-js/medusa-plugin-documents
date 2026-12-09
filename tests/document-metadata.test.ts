import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { normalizeDocumentMetadata, validateDocumentJobRequest } from "../src/lib/job-schema";
import { submitDocumentJob, retryDocumentJob } from "../src/async";
import { canonical } from "../src/lib/schema";
import { documentMetadata, documents } from "../src/lib/admin";
import type { DocumentMetadata, DocumentJobRequest } from "../src/lib/job-types";
const input:DocumentJobRequest<"invoice">={provider_id:"fixture",format:"csv",filename:"invoice.csv",input:{templateRef:"application-owned",data:{title:"Provider input"}},owner_scope:"merchant:test",idempotency_key:"metadata-1",access:"public"};

test("metadata is an independent generic JSON object with nested arrays and null values",()=>{
 const metadata:DocumentMetadata={source:{entity:"shipment",id:"shipment_1"},flags:[true,null,{revision:2}],nothing:null};
 const request=validateDocumentJobRequest({...input,metadata});assert.deepEqual(request.metadata,metadata);assert.deepEqual(request.input,input.input);assert.notEqual(request.metadata,metadata);
 metadata.source={entity:"changed"};assert.equal((request.metadata!.source as Record<string,unknown>).entity,"shipment");
 assert.deepEqual(normalizeDocumentMetadata(Object.assign(Object.create(null),{custom:"value"})),{custom:"value"});
 for(const value of [undefined,null,{}])assert.deepEqual(normalizeDocumentMetadata(value),{});
});
test("metadata rejects nonobjects, non-JSON values and unsafe object keys",()=>{
 const accessor=Object.defineProperty({},"hidden",{enumerable:true,get(){throw Error("Getter must not run");}});
 const symbol={[Symbol("hidden")]:"no"};
 const hole={items:Array(1)};
 const cycle:any={};cycle.self=cycle;
 for(const metadata of [[],"note",1,true,new Date(),new(class{})(),{n:Infinity},{n:NaN},{n:undefined},{f:()=>1},{n:BigInt(1)},JSON.parse('{"__proto__":{"polluted":true}}'),{nested:{constructor:"unsafe"}},Object.create({inherited:true}),accessor,symbol,hole,cycle])
  assert.throws(()=>validateDocumentJobRequest({...input,metadata}),/metadata/i);
});
test("metadata shares depth bounds and enforces a64KiB UTF8 serialized size independently of input",()=>{
 const overhead=Buffer.byteLength(JSON.stringify({note:""}));const exact={note:"x".repeat(64*1024-overhead)};
 assert.deepEqual(normalizeDocumentMetadata(exact),exact);assert.throws(()=>normalizeDocumentMetadata({note:exact.note+"x"}),/64 KiB/);
 assert.throws(()=>normalizeDocumentMetadata({note:"é".repeat(33000)}),/64 KiB/);
 let deep:any={value:true};for(let index=0;index<25;index++)deep={nested:deep};assert.throws(()=>normalizeDocumentMetadata(deep),/nesting/i);
 const providerInput={payload:"x".repeat(100000)};assert.doesNotThrow(()=>validateDocumentJobRequest({...input,input:providerInput,metadata:{marker:"small"}}));
});
function fixture(){const rows:any[]=[];const service:any={tagDefinitions:[],privateStorageVerified:true,jobProviders:new Map([["fixture",{formats:["csv"]}]]),admitDocumentJob:async(data:any)=>{const saved=rows.find(row=>row.idempotency_key===data.idempotency_key);if(saved){if(saved.fingerprint!==data.fingerprint)throw Error("Idempotency conflict");return saved;}const row={...data,id:`job-${rows.length}`,status:"queued"};rows.push(row);return row;},prepareDocumentJobDispatch:async()=>null};return {rows,service,container:{resolve:()=>service} as any};}
test("empty, omitted and null metadata preserve historical request fingerprints and persisted defaults",async()=>{
 const {container,rows}=fixture();const first=await submitDocumentJob(container,input);assert.deepEqual(first.metadata,{});
 const previousFingerprint=createHash("sha256").update(canonical(validateDocumentJobRequest(input))).digest("hex");assert.equal(first.fingerprint,previousFingerprint);
 for(const metadata of [{},null])assert.equal((await submitDocumentJob(container,{...input,metadata})).id,first.id);
 assert.equal(rows.length,1);
});
test("nonempty metadata participates in canonical idempotency and is persisted separately from provider input",async()=>{
 const {container,rows}=fixture();const first=await submitDocumentJob(container,{...input,metadata:{custom_id:"custom_1",nested:{a:1,b:2}}});
 const same=await submitDocumentJob(container,{...input,metadata:{nested:{b:2,a:1},custom_id:"custom_1"}});assert.equal(same.id,first.id);assert.equal(rows.length,1);assert.deepEqual(rows[0].metadata,{custom_id:"custom_1",nested:{a:1,b:2}});assert.deepEqual(rows[0].input,input.input);
 await assert.rejects(submitDocumentJob(container,{...input,metadata:{custom_id:"custom_2"}}),/conflict/i);
});
test("retry preserves the saved metadata and job identity",async()=>{
 const {container,service}=fixture();const saved:any={...input,id:"job",status:"failed",metadata:{external_reference:"ref-1"},attempt_count:1};service.retrieveDocumentJob=async()=>saved;service.controlDocumentJob=async(id:string,action:string)=>{assert.equal(id,"job");assert.equal(action,"retry");saved.status="queued";return saved;};
 const result=await retryDocumentJob(container,"job");assert.equal(result.id,"job");assert.deepEqual(result.metadata,{external_reference:"ref-1"});
});
test("HTTP admits generic metadata and safe projections expose it without provider input",async()=>{
 let saved:any,response:any,status:number|undefined;const {service}=fixture();const admit=service.admitDocumentJob;service.admitDocumentJob=async(data:any)=>{saved=data;return admit(data);};const req:any={method:"POST",auth_context:{actor_type:"user",actor_id:"actor"},body:{...input,metadata:{arbitrary_key:"arbitrary-value"}},scope:{resolve:()=>service}};delete req.body.owner_scope;const res:any={status:(n:number)=>{status=n;return res;},json:(data:any)=>response=data};await documents(req,res);assert.equal(status,202);assert.deepEqual(saved.metadata,{arbitrary_key:"arbitrary-value"});assert.equal(saved.owner_scope,"merchant:actor");assert.deepEqual(response.document.metadata,saved.metadata);assert.equal("input" in response.document,false);
 const projected=documentMetadata({status:"running",metadata:{business_reference:"value"},input:{secret:"hidden"},checkpoint:{internal:"hidden"}} as never);assert.deepEqual(projected.metadata,{business_reference:"value"});assert.equal("input" in projected,false);assert.equal("checkpoint" in projected,false);assert.deepEqual(documentMetadata({status:"ready"}).metadata,{});
 service.listAndCountDocumentJobs=async(_:unknown,options:any)=>{assert(options.select.includes("metadata"));assert(!options.select.includes("input"));return [[{id:"job",status:"queued",metadata:{arbitrary_key:"arbitrary-value"}}],1];};await documents({...req,method:"GET",query:{}},res);assert.deepEqual(response.documents[0].metadata,{arbitrary_key:"arbitrary-value"});
 service.listAndCountGeneratedDocuments=async(_:unknown,options:any)=>{assert(!options.select.includes("metadata"));return [[{id:"old",status:"ready"}],1];};await documents({...req,method:"GET",query:{legacy:"true"}},res);assert.deepEqual(response.documents[0].metadata,{});
});
