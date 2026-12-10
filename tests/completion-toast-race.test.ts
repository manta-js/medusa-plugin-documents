import assert from "node:assert/strict";
import test from "node:test";
import { createDocumentWatcher } from "../src/admin/lib/completion-watcher";

function raceFixture() {
  let release!: () => void;
  let reached!: () => void;
  const held = new Promise<void>(resolve => { reached = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  let blocked = false;
  let terminalRead = false;
  let generation = "old";
  let owner = "first";
  const document = () => ({ id: "job", filename: "report.pdf", status: generation === "old" ? "failed" : "ready", requested_by: { type: "user" as const, id: owner, name: owner }, requested_at: generation });
  const create = (actor: string, notices: string[]) => createDocumentWatcher({
    async request<T>(path: string): Promise<T> {
      if (path === "/admin/users/me") {
        if (actor === "first" && terminalRead && !blocked) { blocked = true; reached(); await gate; }
        return { user: { id: actor } } as T;
      }
      if (path.endsWith("/settings")) return { admin: { completion_toasts: true } } as T;
      const value = document();
      if (actor === "first" && generation === "old") terminalRead = true;
      return { document: value } as T;
    },
    notify(value) { notices.push(`${value.status}:${value.requested_at}`); },
    async wait() {}, now: Date.now,
  });
  return { held, release: () => release(), retry: (actor: string) => { generation = "new"; owner = actor; }, create };
}

test("accepted same-user retry is followed while the previous terminal actor check is pending", async () => {
  const f = raceFixture(); const notices: string[] = []; const watch = f.create("first", notices);
  const old = watch("job"); await f.held;
  f.retry("first"); const current = watch("job");
  await new Promise<void>(resolve => setImmediate(resolve)); f.release();
  await Promise.all([old, current]);
  assert.deepEqual(notices, ["ready:new"]);
});
test("another user's retry never shows the previous user's stale terminal snapshot", async () => {
  const f = raceFixture(); const first: string[] = []; const second: string[] = [];
  const old = f.create("first", first)("job"); await f.held;
  f.retry("second"); const current = f.create("second", second)("job");
  await new Promise<void>(resolve => setImmediate(resolve)); f.release();
  await Promise.all([old, current]);
  assert.deepEqual(first, []); assert.deepEqual(second, ["ready:new"]);
});
