import {test} from "node:test";
import assert from "node:assert/strict";
import {documents} from "../src/lib/admin";
function fixture(query:Record<string,string>) {
 let received:any;let payload:any;
 const module={listAndCountDocumentJobs:async(f:any,c:any)=>{received={f,c};return [[],57];}};
 const adapter={assertJobScope:()=>{},jobFilter:()=>({trusted_scope:"personal"})};
 const scope={hasRegistration:()=>true,resolve:(name:string)=>name==="documentCommerceAccess"?adapter:module};
 return {req:{method:"GET",auth_context:{actor_type:"user",actor_id:"u"},scope,query} as any,response:{json:(p:any)=>{payload=p;}} as any,result:()=>({received,payload})};
}
test("document sorting reaches storage with scope, filters and full-result pagination",async()=>{
 const f=fixture({order:"filename",q:"catalog",status:"ready",format:"pdf",access:"private",limit:"20",offset:"40"});
 await documents(f.req,f.response);const {received,payload}=f.result();
 assert.deepEqual(received.c.order,{filename:"ASC",id:"ASC"});assert.equal(received.c.take,20);assert.equal(received.c.skip,40);assert.equal(payload.count,57);assert.equal(received.f.status,"ready");assert.equal(received.f.trusted_scope,"personal");assert.equal(received.f.$or[0].filename.$ilike,"%catalog%");
});
test("unknown and injected sort fields are rejected before document storage",async()=>{
 for(const order of ["owner_scope","created_at;DROP TABLE","--filename","input.secret"]){const f=fixture({order});await assert.rejects(documents(f.req,f.response),(e:any)=>e.type==="invalid_data");assert.equal(f.result().received,undefined);}
});
