import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

for (const auth of ["session", "jwt", "default"]) {
  test(`Admin ${auth} requests and download use native configured backend/auth`, () => {
    // Fresh browser-like context per native bundler configuration. Exercise the
    // installed public SDK rather than mocking its header/auth implementation.
    const script = `
      globalThis.__BACKEND_URL__ = ${auth === "default" ? "undefined" : '"https://backend.example.test/backend"'};
      globalThis.__AUTH_TYPE__ = ${auth === "default" ? "undefined" : JSON.stringify(auth)};
      globalThis.__JWT_TOKEN_STORAGE_KEY__ = "custom-native-admin-token";
      const storageReads = [];
      globalThis.window = { location: { origin: "https://admin.example.test" }, localStorage: {
        getItem(key) { storageReads.push(key); return key === "custom-native-admin-token" ? "native-token" : null; },
        setItem() {}, removeItem() {},
      } };
      const requests = [];
      globalThis.fetch = async (url, init) => {
        requests.push({ url: String(url), credentials: init.credentials, authorization: init.headers.get("authorization"), body: init.body });
        return new Response(init.headers.get("accept") === "application/json" ? JSON.stringify({ documents: [] }) : "file-bytes", { status: 200 });
      };
      const imported = await import(${JSON.stringify(pathToFileURL(resolve("src/admin/lib/client.ts")).href)});
      const client = imported.default ?? imported;
      await client.documentRequest("/admin/manta/documents?limit=20");
      await client.documentRequest("/admin/manta/documents/job/retry", "POST");
      const blob = await client.documentDownload("/admin/manta/documents/job/download");
      console.log(JSON.stringify({ requests, storageReads, content: await blob.text() }));
    `;
    const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", script], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    const payload = JSON.parse(result.stdout.trim());
    assert.equal(payload.content, "file-bytes");
    assert.equal(payload.requests.length, 3);
    for (const request of payload.requests) {
      assert.ok(request.url.startsWith(auth === "default" ? "https://admin.example.test/admin/manta/documents" : "https://backend.example.test/backend/admin/manta/documents"));
      assert.equal(request.credentials, auth === "jwt" ? "omit" : "include");
      if (auth === "jwt") assert.equal(request.authorization, "Bearer native-token");
    }
    assert.equal(payload.requests[1].body, "{}");
    if (auth === "jwt") assert.ok(payload.storageReads.includes("custom-native-admin-token"));
  });
}
