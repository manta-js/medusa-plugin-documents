import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const load = createRequire(__filename);
const admin = load(process.env.DOCUMENT_SCOPE_BASELINE_ADMIN ?? "../src/lib/admin");
const actor = { actor_type: "user", actor_id: "merchant_test" };
function fixture(owner_scope: string) {
 let writes = 0;
 const job = { id: "job_scope", owner_scope, status: "ready", file_id: "file_scope", filename: "report.pdf", format: "pdf" };
 const service = { retrieveDocumentJob: async () => job, listAndCountDocumentJobs: async () => [[job],1], requestDocumentJobCancellation: async () => { writes++; return job; } };
 const scope = { resolve: () => service, hasRegistration: () => false };
 return { req: { auth_context: actor, params: { id: job.id }, scope }, writes: () => writes };
}
test("generic document ID cannot read a Company-owned job", async () => {
 const { req } = fixture("company:company_scope");
 await assert.rejects(admin.document(req, { json() {} }), (error: {type?:string}) => error.type === "not_found");
});
if (!process.env.DOCUMENT_SCOPE_BASELINE_ADMIN) {
 test("fallback separates trusted company markers and quarantines unresolved order owners", async () => {
  for (const owner of ["company:c", "demo:company:c"]) {
   const {req} = fixture(owner);let result:any;
   await admin.companyDocument(req,{json:(x:any)=>{result=x;}});assert.equal(result.document.id,"job_scope");
  }
  for (const owner of ["merchant:alice","application:custom","demo:order:unknown"]) {
   const {req}=fixture(owner);
   await assert.rejects(admin.companyDocument(req,{json(){}}),(e:{type?:string})=>e.type==="not_found");
  }
  const {req}=fixture("demo:order:unknown");
  await assert.rejects(admin.document(req,{json(){}}),(e:{type?:string})=>e.type==="not_found");
 });
 test("opposite facade rejects all actions before mutation or File access",async()=>{
  for(const name of ["document","cancel","retry","download","documentUrl"]){
   const {req,writes}=fixture("demo:company:c");
   await assert.rejects(admin[name](req,{json(){},status(){return this;},setHeader(){}}),(e:{type?:string})=>e.type==="not_found");assert.equal(writes(),0);
  }
 });
 test("Company HTTP admission and previews cannot fabricate ownership from body",async()=>{
  for(const name of ["companyDocuments","companyTemplatePreview"]){
   const {req}=fixture("merchant:a");
   await assert.rejects(admin[name]({...req,method:"POST",body:{provider_id:"pdf",input:{company_id:"forged"}}},{}),(e:{type?:string})=>e.type==="not_allowed");
  }
 });
 test("route scope cannot be overridden through queries or request body",async()=>{
  for(const query of [{context:"company"},{segment:"company"},{commerce_scope:"company"}]){
   const {req}=fixture("merchant:a");
   await assert.rejects(admin.documents({...req,method:"GET",query},{}),(e:{type?:string})=>e.type==="invalid_data");
  }
 });
}
if (!process.env.DOCUMENT_SCOPE_BASELINE_ADMIN) {
 test("host scope filter reaches native storage before pagination and its guard covers direct IDs",async()=>{
  let received:any;let guarded:any;
  const adapter={jobFilter:(segment:string)=>({trusted_scope:segment}),assertJobScope:(input:any)=>{guarded=input;}};
  const job={id:"job",owner_scope:"demo:order:o",status:"failed"};
  const service={listAndCountDocumentJobs:async(f:any,c:any)=>{received={f,c};return [[job],41];},retrieveDocumentJob:async()=>job};
  const scope={hasRegistration:(name:string)=>name==="documentCommerceAccess",resolve:(name:string)=>name==="documentCommerceAccess"?adapter:service};
  let payload:any;const req={method:"GET",auth_context:actor,params:{id:"job"},query:{limit:"20",offset:"20",status:"failed"},scope};
  await admin.companyDocuments(req,{json:(x:any)=>{payload=x;}});
  assert.equal(received.f.trusted_scope,"company");assert.equal(received.f.status,"failed");assert.equal(received.c.take,20);assert.equal(received.c.skip,20);assert.equal(payload.count,41);
  await admin.companyDocument(req,{json(){}});assert.equal(guarded.segment,"company");assert.equal(guarded.job.id,"job");
 });
}
