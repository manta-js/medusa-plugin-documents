import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { requestedByLabel } from "../src/admin/lib/document-display";

test("plain requester labels preserve user names and distinguish automation and historic rows", () => {
  assert.equal(requestedByLabel({ requested_by: { type: "user", id: "alice", name: "Alice Owen" } }), "Alice Owen");
  assert.equal(requestedByLabel({ requested_by: { type: "user", id: "old", name: null } }), "Unknown");
  assert.equal(requestedByLabel({ requested_by: { type: "workflow", name: "Daily export" } }), "Workflow: Daily export");
  assert.equal(requestedByLabel({ requested_by: { type: "system", name: "Importer" } }), "System: Importer");
  assert.equal(requestedByLabel({ requested_by: { type: "system" } }), "System");
  assert.equal(requestedByLabel({ requested_by: null }), "Unknown");
  assert.equal(requestedByLabel({}), "Unknown");
});
test("real document drawer renders requester and current date separately from initial creation", () => {
  const script = `
    const React = require('react');
    const {renderToStaticMarkup} = require('react-dom/server');
    const Module = require('node:module'); const load = Module._load;
    const element = ({children}) => React.createElement('div',null,children);
    const Drawer = Object.assign(element, {Content:element,Header:element,Title:element,Description:element,Body:element,Footer:element});
    Module._load = function(id,...args) {
      if (id === '@medusajs/dashboard/hooks') return {useDate:()=>({getFullDate:({date})=>'Native formatted '+new Date(date).toISOString()})};
      if (id === '@medusajs/ui') return {Drawer,Text:element,StatusBadge:element,TooltipProvider:element,Input:() => null};
      if (id === './document-preview') return {DocumentPreviewPane:() => null};
      return load.call(this,id,...args);
    };
    const {DocumentReviewDrawer} = require(${JSON.stringify(resolve("src/admin/components/document-review-drawer.tsx"))});
    console.log(renderToStaticMarkup(React.createElement(DocumentReviewDrawer, {document:{id:'job',filename:'report.pdf',format:'pdf',status:'queued',requested_by:{type:'user',id:'alice',name:'Alice Owen'},requested_at:'2026-12-10T10:00:00Z',created_at:'2026-12-09T08:00:00Z'},onClose() {}})));
  `;
  const result = spawnSync(process.execPath, ["--import", "tsx", "--eval", script], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Requested by<\/dt><dd[^>]*>Alice Owen/);
  assert.ok(result.stdout.includes("Native formatted 2026-12-10T10:00:00.000Z"));
  assert.ok(result.stdout.includes("Native formatted 2026-12-09T08:00:00.000Z"));
});
