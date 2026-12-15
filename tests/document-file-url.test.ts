import assert from "node:assert/strict";
import test from "node:test";
import * as admin from "../src/lib/admin";

function fixture(job: Record<string, unknown>, nativeUrl = "https://files.test/private?X-Amz-Date=20261209T010203Z&X-Amz-Expires=600&X-Amz-Signature=secret") {
  let response: any;
  let retrievals = 0;
  const headers: Record<string, string> = {};
  const req = {
    params: { id: "job" },
    auth_context: { actor_type: "user", actor_id: "merchant_test" },
    scope: { resolve: (key: string) => key === "file"
      ? { retrieveFile: async (id: string) => { assert.equal(id, "native-file"); retrievals++; return { url: nativeUrl }; } }
      : { retrieveDocumentJob: async (_: string, config: any) => {
        assert.ok(config.select.includes("owner_scope"));
        assert.ok(config.select.includes("access"));
        assert.ok(config.select.includes("public_url"));
        assert.equal(config.select.includes("input"), false);
        return { id: "job", owner_scope: "merchant:merchant_test", status: "ready", file_id: "native-file", access: "private", ...job };
      } } },
  };
  const res = { setHeader: (name: string, value: string) => { headers[name] = value; }, json: (body: any) => { response = body; } };
  return { req, res, headers, response: () => response, retrievals: () => retrievals };
}
const invoke = (f: ReturnType<typeof fixture>) => admin.documentUrl(f.req as never, f.res as never);
test("public links use the saved native upload URL without signing", async () => {
  const f = fixture({ access: "public", public_url: "https://cdn.test/report.pdf" });
  await invoke(f);
  assert.deepEqual(f.response(), { url: "https://cdn.test/report.pdf", access: "public", expires_at: null });
  assert.equal(f.retrievals(), 0);
  assert.equal(f.headers["Cache-Control"], "private, no-store");
});
test("private links delegate signing to native File and report native expiry", async () => {
  const f = fixture({ public_url: "https://ignored.test/" });
  await invoke(f);
  assert.equal(f.retrievals(), 1);
  assert.equal(f.response().access, "private");
  assert.equal(f.response().expires_at, "2026-12-09T01:12:03.000Z");
  assert.equal(f.headers["Cache-Control"], "private, no-store");
});
test("private providers without parseable expiry retain their unmodified native URL", async () => {
  const f = fixture({}, "https://files.test/native?opaque=token");
  await invoke(f);
  assert.deepEqual(f.response(), { url: "https://files.test/native?opaque=token", access: "private", expires_at: null });
});
test("URL reads require merchant authentication before storage", async () => {
  for (const context of [undefined, { actor_type: "customer", actor_id: "customer" }]) {
    const f = fixture({});
    f.req.auth_context = context as any;
    await assert.rejects(invoke(f), /Merchant authentication required/);
    assert.equal(f.retrievals(), 0);
  }
});
test("URL reads reject unfinished jobs and missing native file references", async () => {
  for (const job of [{ status: "queued" }, { status: "failed" }, { file_id: null }]) {
    const f = fixture(job);
    await assert.rejects(invoke(f), /not ready/);
    assert.equal(f.retrievals(), 0);
  }
});
test("unavailable, unsafe and signed public URLs require regeneration without fallback signing", async () => {
  for (const public_url of [null, "", "javascript:alert(1)", "https://user:secret@files.test/doc", "https://files.test/doc?X-Amz-Signature=secret"]) {
    const f = fixture({ access: "public", public_url });
    await assert.rejects(invoke(f), /public URL.*regenerat/i);
    assert.equal(f.retrievals(), 0);
  }
});
test("invalid native private URLs are never returned", async () => {
  for (const nativeUrl of ["javascript:alert(1)", "not-a-url", "ftp://files.test/doc"]) {
    await assert.rejects(invoke(fixture({}, nativeUrl)), /File provider.*URL/i);
  }
});
test("metadata exposes immutable visibility but excludes the stored URL", () => {
  const result = admin.documentMetadata({ status: "ready", access: "public", public_url: "https://files.test/doc" } as never);
  assert.equal(result.access, "public");
  assert.equal("public_url" in result, false);
});
