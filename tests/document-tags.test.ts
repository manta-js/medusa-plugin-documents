import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { defineDocumentTags, normalizeDocumentTags, validateRegisteredDocumentTags } from "../src/lib/document-tags";
import { validateDocumentJobRequest } from "../src/lib/job-schema";
import { submitDocumentJob, retryDocumentJob } from "../src/async";
import { canonical } from "../src/lib/schema";
import { documents, documentTags } from "../src/lib/admin";

const definitions = [{ id: "invoice", label: "Invoice" }, { id: "packing-slip", label: "Packing slip" }] as const;
const input = { provider_id: "fixture", format: "csv", filename: "invoice.csv", input: {}, owner_scope: "merchant:test", idempotency_key: "invoice-1", access: "public" as const };

test("tag definitions preserve literal IDs and reject ambiguous or unsafe registries", () => {
  const registry = defineDocumentTags(definitions);
  const literal: "invoice" = registry[0].id;
  assert.equal(literal, "invoice");
  for (const tags of [[{id:"Invoice",label:"Invoice"}], [{id:"invoice",label:""}], [definitions[0],definitions[0]], [{id:"invoice",label:"x\nlabel"}], Array.from({length:101},(_,i)=>({id:`tag-${i}`,label:"Tag"}))])
    assert.throws(() => defineDocumentTags(tags), /tag/i);
});
test("request tags are canonical, bounded, and must be registered", () => {
  assert.deepEqual(normalizeDocumentTags([" packing-slip ", "invoice", "invoice"]), ["invoice", "packing-slip"]);
  assert.deepEqual(validateDocumentJobRequest({...input,tags:["packing-slip"," invoice ","invoice"]}).tags,["invoice","packing-slip"]);
  assert.deepEqual(validateRegisteredDocumentTags(["invoice"],definitions),["invoice"]);
  assert.throws(()=>validateRegisteredDocumentTags(["unknown"],definitions),/registered/i);
  assert.throws(()=>validateRegisteredDocumentTags(["invoice"],[]),/registered/i);
  for(const tags of ["invoice",[""],["Invoice"],Array(21).fill("invoice"),[null]])
    assert.throws(()=>validateDocumentJobRequest({...input,tags}),/tag/i);
});
function fixture() {
  const rows:any[]=[];
  const service:any={tagDefinitions:definitions,privateStorageVerified:true,jobProviders:new Map([["fixture",{formats:["csv"]}]]),admitDocumentJob:async(data:any)=>{const saved=rows.find(r=>r.idempotency_key===data.idempotency_key);if(saved){assert.equal(saved.fingerprint,data.fingerprint);return saved;}const row={...data,id:`job-${rows.length}`,status:"queued"};rows.push(row);return row;},prepareDocumentJobDispatch:async()=>null};
  return {rows,service,container:{resolve:()=>service} as any};
}
test("tag order and duplicates preserve idempotency; empty tags preserve old request fingerprints", async()=>{
  const {container,rows}=fixture();
  const first=await submitDocumentJob(container,{...input,tags:["packing-slip","invoice","invoice"]});
  const second=await submitDocumentJob(container,{...input,tags:[" invoice ","packing-slip"]});
  assert.equal(first.id,second.id);assert.equal(rows.length,1);assert.deepEqual(first.tags,["invoice","packing-slip"]);
  const untagged={...input,idempotency_key:"old-request"};
  const old=await submitDocumentJob(container,untagged);
  assert.equal(old.fingerprint,createHash("sha256").update(canonical(validateDocumentJobRequest(untagged))).digest("hex"));
  const empty=await submitDocumentJob(container,{...untagged,tags:[]});assert.equal(empty.id,old.id);
  await assert.rejects(submitDocumentJob(container,{...input,tags:["not-registered"]}),/registered/i);
});
test("retry keeps the saved tags and does not resubmit altered metadata",async()=>{
 const {container,service}=fixture();const saved:any={...input,id:"job",status:"failed",tags:["invoice"],attempt_count:1};
 service.retrieveDocumentJob=async()=>saved;service.controlDocumentJob=async(id:string,action:string)=>{assert.equal(id,"job");assert.equal(action,"retry");saved.status="queued";return saved;};
 const retried=await retryDocumentJob(container,"job");assert.deepEqual(retried.tags,["invoice"]);assert.equal(retried.id,"job");
});
test("HTTP exposes safe registered tags and filters exact membership before paging/count",async()=>{
 let filter:any,options:any,response:any;
 const service={tagDefinitions:definitions,listAndCountDocumentJobs:async(f:any,o:any)=>{filter=f;options=o;return [[{id:"tagged",status:"queued",tags:["invoice"]}],27];}};
 const req:any={method:"GET",auth_context:{actor_type:"user",actor_id:"merchant"},query:{tag:"invoice",limit:"5",offset:"10"},scope:{resolve:()=>service}};
 const res:any={json:(value:any)=>response=value};await documents(req,res);
 assert.deepEqual(filter.tags,{$contains:["invoice"]});assert.equal(options.skip,10);assert.equal(options.take,5);assert.equal(response.count,27);assert.deepEqual(response.documents[0].tags,["invoice"]);
 await documentTags(req,res);assert.deepEqual(response,{tags:definitions});
 await assert.rejects(documents({...req,query:{legacy:"true",tag:"invoice"}},res),/pagination|filter/i);
});
