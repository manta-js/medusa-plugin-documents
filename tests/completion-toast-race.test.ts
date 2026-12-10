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
  const old = watch("job", "old"); await f.held;
  f.retry("first"); const current = watch("job", "new");
  await new Promise<void>(resolve => setImmediate(resolve)); f.release();
  await Promise.all([old, current]);
  assert.deepEqual(notices, ["ready:new"]);
});
test("another user's retry never shows the previous user's stale terminal snapshot", async () => {
  const f = raceFixture(); const first: string[] = []; const second: string[] = [];
  const old = f.create("first", first)("job", "old"); await f.held;
  f.retry("second"); const current = f.create("second", second)("job", "new");
  await new Promise<void>(resolve => setImmediate(resolve)); f.release();
  await Promise.all([old, current]);
  assert.deepEqual(first, []); assert.deepEqual(second, ["ready:new"]);
});

test("same-user opted-out retry cannot be adopted by a held previous terminal watch", async () => {
  const f = raceFixture(); const notices: string[] = []; const watch = f.create("first", notices);
  const old = watch("job", "old"); await f.held;
  f.retry("first"); f.release();
  await old;
  assert.deepEqual(notices, []);
});
test("accepted timestamp fences a retry before the first delayed detail observation", async () => {
  let release!: () => void; let reached!: () => void;
  const firstRead = new Promise<void>(resolve => { reached = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const notices: string[] = [];
  let generation = "old";
  const watch = createDocumentWatcher({
    async request<T>(path: string): Promise<T> {
      if (path === "/admin/users/me") return { user: { id: "alice" } } as T;
      if (path.endsWith("/settings")) return { admin: { completion_toasts: true } } as T;
      reached(); await gate;
      return { document: { id: "job", filename: "report.pdf", status: "ready", requested_by: { type: "user", id: "alice", name: "Alice" }, requested_at: generation } } as T;
    },
    notify(document) { notices.push(document.requested_at!); }, async wait() {}, now: Date.now,
  });
  const previous = watch("job", "old"); await firstRead;
  generation = "new"; release(); await previous;
  assert.deepEqual(notices, []);
  await watch("job", "new"); assert.deepEqual(notices, ["new"]);
});
