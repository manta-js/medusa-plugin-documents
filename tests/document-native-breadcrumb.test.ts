import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {createRequire} from "node:module";
import {resolve} from "node:path";
import vm from "node:vm";
import ts from "typescript";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
function route(path:string){const file=resolve(path);const actual=createRequire(file);const exports:any={};vm.runInNewContext(ts.transpileModule(process.env.DOCUMENT_BREADCRUMB_BASELINE_COMMIT ? execFileSync("git",["show",process.env.DOCUMENT_BREADCRUMB_BASELINE_COMMIT+":"+path],{encoding:"utf8"}) : readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports,require(id:string){if(id==="react-router-dom")return {useLoaderData(){throw new Error("Native breadcrumb shell is outside the matched detail route loader context");}};if(id.endsWith("components/documents-page"))return {default:()=>null};if(id.endsWith("lib/client"))return {documentRequest:async()=>({document:{filename:"Native named QA.pdf"}})};return actual(id);}});return exports;}
for(const base of ["documents","b2b/documents"]){
 test(`${base} breadcrumb shell receives native match.loaderData and exposes the actual filename`,async()=>{const r=route(`src/admin/routes/${base}/[id]/page.tsx`);const data=await r.loader({params:{id:"owned_document_id"}});const match={loaderData:data,params:{id:"owned_document_id"}};const label=r.handle.breadcrumb(match);assert.equal(renderToStaticMarkup(React.createElement(React.Fragment,null,label)),"Native named QA.pdf");assert.equal(r.handle.seo(match).title,"Native named QA.pdf");});
 test(`${base} missing loader data cannot crash the native shell or invent an ID title`,()=>{const r=route(`src/admin/routes/${base}/[id]/page.tsx`);for(const match of [undefined,{}, {loaderData:undefined}]){const label=r.handle.breadcrumb(match);assert.equal(renderToStaticMarkup(React.createElement(React.Fragment,null,label)),"Document");assert.equal(r.handle.seo(match).title,"Document");}});
}
