import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

test("public watcher and automatic native requests share one SPA-safe authenticated subscription", () => {
  const script = `
    const Module = require('node:module');
    const load = Module._load;
    const notices = [];
    Module._load = function(id, ...args) {
      if (id === '@medusajs/ui') return { toast: { success: (title, options) => notices.push({title,options}), error: (title, options) => notices.push({title,options}) } };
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
      location: { origin: 'https://admin.example.test', pathname: '/control/orders' }
    };
    globalThis.PopStateEvent = class { constructor(type) { this.type = type; } };
    const requests = [];
    const document = {id:'job',filename:'report.pdf',status:'ready', requested_by:{type:'user',id:'alice',name:'Alice Owen'},requested_at:'2026-12-10T09:00:00Z'};
    globalThis.fetch = async (url, init) => {
      requests.push({url:String(url),auth:init.headers.get('authorization'),signal:!!init.signal,method:init.method});
      const path = new URL(url).pathname;
      const data = path === '/admin/users/me' ? {user:{id:'alice'}} : path.endsWith('/settings') ? {admin:{completion_toasts:true}} : {document};
      return new Response(JSON.stringify(data),{status:200});
    };
    const {documentRequest} = require(${JSON.stringify(resolve("src/admin/lib/client.ts"))});
    const {watchDocument} = require(${JSON.stringify(resolve("src/admin/lib/watch-document.ts"))});
    (async () => {
      await documentRequest('/admin/manta/documents', 'POST', {});
      await documentRequest('/admin/manta/documents/templates/preview', 'POST', {});
      await watchDocument('job');
      await new Promise(resolve => setImmediate(resolve));
      await watchDocument('job');
      notices[0].options.action.onClick();
      const before = requests.length;
      await documentRequest('/admin/manta/documents/job/retry', 'POST', {}, {completionToasts:false});
      await watchDocument('job', {completionToasts:false});
      console.log(JSON.stringify({notices,destination,requests, optOutRequests:requests.length-before}));
    })().catch(error => {console.error(error);process.exitCode=1;});
  `;
  const result = spawnSync(process.execPath, ["--import", "tsx", "--eval", script], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout.trim());
  assert.equal(output.notices.length, 1);
  assert.equal(output.notices[0].title, "Document ready");
  assert.equal(output.notices[0].options.id, "document:job:2026-12-10T09:00:00Z");
  assert.equal(output.notices[0].options.action.label, "Open Documents");
  assert.equal(output.destination, "/control/documents?q=job");
  assert.ok(output.requests.every((request: { auth: string }) => request.auth === "Bearer native-jwt"));
  assert.ok(output.requests.filter((request: { method: string }) => request.method !== "POST").every((request: { signal: boolean }) => request.signal));
  assert.equal(output.optOutRequests, 1);
});
