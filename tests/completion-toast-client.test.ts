import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

for (const [origin, override, destination] of [
 ["/control/orders", undefined, "/control/documents?q=job"],
 ["/control/b2b/orders", undefined, "/control/b2b/documents?q=job"],
 ["/control/orders", "/b2b/documents", "/control/b2b/documents?q=job"],
] as const) test(`public watcher preserves ${origin} origin and ${override ?? "automatic"} route through async navigation`, () => {
  const script = `
    const Module = require('node:module');
    const load = Module._load;
    const notices = globalThis.__nativeToastNotices = [];
    let esmUiLoads = 0;
    Module.registerHooks({ resolve(specifier, context, nextResolve) {
      if (specifier === '@medusajs/ui' && context.conditions.includes('import')) {
        esmUiLoads++;
        return {url:'data:text/javascript,' + encodeURIComponent('export const toast = {success: (title,options) => globalThis.__nativeToastNotices.push({title,options}),error: (title,options) => globalThis.__nativeToastNotices.push({title,options})};'),shortCircuit:true};
      }
      return nextResolve(specifier,context);
    }});
    Module._load = function(id, ...args) {
      if (id === '@medusajs/ui') throw new Error('CJS toast store must not be used by the native watcher');
      return load.call(this,id,...args);
    };
    globalThis.__BACKEND_URL__ = 'https://backend.example.test';
    globalThis.__AUTH_TYPE__ = 'jwt';
    globalThis.__JWT_TOKEN_STORAGE_KEY__ = 'native-token-key';
    globalThis.__BASE__ = '/control';
    let destination;
    globalThis.window = {
      localStorage: { getItem: () => 'native-jwt', setItem() {}, removeItem() {} },
      history: { pushState: (_a,_b,path) => { destination = path; } },
      dispatchEvent() {},
      location: { origin: 'https://admin.example.test', pathname: ${JSON.stringify(origin)} }
    };
    globalThis.PopStateEvent = class { constructor(type) { this.type = type; } };
    const requests = [];
    const document = {id:'job',filename:'report.pdf',status:'ready', requested_by:{type:'user',id:'alice',name:'Alice Owen'},requested_at:'2026-12-10T09:00:00Z'};
    globalThis.fetch = async (url, init) => {
      requests.push({url:String(url),auth:init.headers.get('authorization'),signal:!!init.signal,method:init.method});
      const path = new URL(url).pathname;
      if (init.method === 'POST') window.location.pathname = '/control/products';
      const data = path === '/admin/users/me' ? {user:{id:'alice'}} : path.endsWith('/settings') ? {admin:{completion_toasts:true}} : {document};
      return new Response(JSON.stringify(data),{status:200});
    };
    const {documentRequest} = require(${JSON.stringify(resolve("src/admin/lib/client.ts"))});
    const {watchDocument} = require(${JSON.stringify(resolve("src/admin/lib/watch-document.ts"))});
    (async () => {
      await documentRequest('/admin/manta/documents', 'POST', {}, {documentsBasePath:${JSON.stringify(override)}});
      await documentRequest('/admin/manta/documents/templates/preview', 'POST', {});
      await watchDocument(document);
      await new Promise(resolve => setImmediate(resolve));
      await watchDocument(document);
      notices[0].options.action.onClick();
      const before = requests.length;
      await documentRequest('/admin/manta/documents/job/retry', 'POST', {}, {completionToasts:false});
      await watchDocument(document, {completionToasts:false});
      console.log(JSON.stringify({notices,destination,requests,esmUiLoads, optOutRequests:requests.length-before}));
    })().catch(error => {console.error(error);process.exitCode=1;});
  `;
  const result = spawnSync(process.execPath, ["--import", "tsx", "--eval", script], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout.trim());
  assert.equal(output.esmUiLoads, 1);
  assert.equal(output.notices.length, 1);
  assert.equal(output.notices[0].title, "Document ready");
  assert.equal(output.notices[0].options.id, "document:job:2026-12-10T09:00:00Z");
  assert.equal(output.notices[0].options.action.label, "Open Documents");
  assert.equal(output.destination, destination);
  assert.ok(output.requests.every((request: { auth: string }) => request.auth === "Bearer native-jwt"));
  assert.ok(output.requests.filter((request: { method: string }) => request.method !== "POST").every((request: { signal: boolean }) => request.signal));
  assert.equal(output.optOutRequests, 1);
});

for (const mode of ["failure", "timeout"]) {
  test(`optional native ESM UI ${mode} resolves quietly before actor or job reads`, () => {
    const source = mode === "failure" ? "throw new Error('UI unavailable');" : "await new Promise(() => {}); export const toast = {};";
    const script = `
      const Module = require('node:module');
      Module.registerHooks({resolve(specifier,context,nextResolve) {
        if (specifier === '@medusajs/ui' && context.conditions.includes('import')) return {url:${JSON.stringify(`data:text/javascript,${encodeURIComponent(source)}`)},shortCircuit:true};
        return nextResolve(specifier,context);
      }});
      const nativeTimeout = globalThis.setTimeout;
      globalThis.setTimeout = (callback,ms,...args) => nativeTimeout(callback,ms === 15000 ? 1 : ms,...args);
      globalThis.window = {location:{origin:'https://admin.example.test'}};
      let requests = 0;
      globalThis.fetch = async () => {requests++; throw new Error('No requests expected');};
      const {watchDocument} = require(${JSON.stringify(resolve("src/admin/lib/watch-document.ts"))});
      watchDocument({id:'job',requested_at:'old'}).then(() => console.log(JSON.stringify({requests}))).catch(error => {console.error(error);process.exitCode=1;});
    `;
    const result = spawnSync(process.execPath, ["--import", "tsx", "--eval", script], { encoding: "utf8", timeout: 5000 });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout.trim()), { requests: 0 });
  });
}

test("accepted request date is captured before delayed UI loading and automatic response mutation", () => {
  const script = `
    const Module = require('node:module');
    let releaseUI; globalThis.__uiGate = new Promise(resolve => {releaseUI=resolve;});
    const notices = globalThis.__nativeToastNotices = [];
    let uiLoads = 0;
    Module.registerHooks({resolve(specifier,context,nextResolve) {
      if (specifier === '@medusajs/ui' && context.conditions.includes('import')) {
        uiLoads++;
        return {url:'data:text/javascript,' + encodeURIComponent('await globalThis.__uiGate; export const toast = {success: (title,options) => globalThis.__nativeToastNotices.push({title,options}),error: (title,options) => globalThis.__nativeToastNotices.push({title,options})};'),shortCircuit:true};
      }
      return nextResolve(specifier,context);
    }});
    globalThis.window = {location:{origin:'https://admin.example.test'}};
    let requests = 0; let generation = 'old';
    globalThis.fetch = async (url) => {
      requests++;
      const path = new URL(url).pathname;
      const document = {id:'job',filename:'report.pdf',status:'ready',requested_by:{type:'user',id:'alice',name:'Alice'},requested_at:generation};
      const body = path === '/admin/users/me' ? {user:{id:'alice'}} : path.endsWith('/settings') ? {admin:{completion_toasts:true}} : {document};
      return new Response(JSON.stringify(body),{status:200});
    };
    const {documentRequest} = require(${JSON.stringify(resolve("src/admin/lib/client.ts"))});
    const {watchDocument} = require(${JSON.stringify(resolve("src/admin/lib/watch-document.ts"))});
    (async () => {
      await watchDocument({id:'legacy'}); await watchDocument({id:'legacy',requested_at:null});
      if (uiLoads || requests) throw new Error('Legacy requests must remain quiet before UI/auth loading');
      const {document} = await documentRequest('/admin/manta/documents', 'POST', {});
      const pending = watchDocument(document);
      document.requested_at = 'new'; generation = 'new'; releaseUI();
      await pending;
      await new Promise(resolve => setImmediate(resolve));
      await watchDocument({id:'job',requested_at:'old'});
      const adopted = notices.length;
      await watchDocument({id:'job',requested_at:'new'});
      console.log(JSON.stringify({adopted,notices}));
    })().catch(error => {console.error(error);process.exitCode=1;});
  `;
  const result = spawnSync(process.execPath, ["--import", "tsx", "--eval", script], { encoding: "utf8", timeout: 5000 });
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout.trim());
  assert.equal(output.adopted, 0);
  assert.equal(output.notices.length, 1);
  assert.equal(output.notices[0].options.id, "document:job:new");
});
