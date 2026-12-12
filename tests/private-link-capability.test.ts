import assert from "node:assert/strict";
import test from "node:test";
import { MedusaError } from "@medusajs/framework/utils";
import DocumentsModuleService from "../src/modules/documents/service";
import { documentSettings } from "../src/lib/admin";
import { canCopyDocumentLink } from "../src/admin/lib/document-link-policy";

test("private link capability defaults to enabled and accepts only explicit boolean opt-out", () => {
  for (const [options, expected] of [[{}, true], [{ private_download_links: false }, false], [{ private_download_links: true }, true]] as const) {
    const service = new DocumentsModuleService({}, options);
    assert.equal(Reflect.get(service, "privateDownloadLinksEnabled"), expected);
  }
  for (const invalid of ["false", "true", 0, 1, null, {}, []]) {
    // Runtime configuration can come from untyped JavaScript/JSON. Do not let a
    // string "false" silently preserve private links in a Local installation.
    const options = JSON.parse(JSON.stringify({ private_download_links: invalid }));
    assert.throws(() => new DocumentsModuleService({}, options), error =>
      error instanceof MedusaError && error.type === MedusaError.Types.INVALID_DATA && /private_download_links/.test(error.message));
  }
});
test("authenticated settings expose the actual private link capability without removing preferences", async () => {
  for (const enabled of [false, true]) {
    const service = new DocumentsModuleService({}, JSON.parse(JSON.stringify({ private_download_links: enabled })));
    let payload: unknown;
    await documentSettings({ auth_context: { actor_type: "user", actor_id: "merchant_test" }, scope: { resolve: () => service } } as never, { setHeader() {}, json(value: unknown) { payload = value; } } as never);
    assert.deepEqual(payload, { admin: { completion_toasts: true }, capabilities: { private_download_links: enabled } });
  }
});
test("UI private Copy is hidden until capability is known to be exactly true", () => {
  for (const access of ["private", undefined] as const) {
    for (const capability of [undefined, null, false, "true", "false", { loading: true }, new Error("settings failed")])
      assert.equal(canCopyDocumentLink({ status: "ready", access }, capability), false);
    assert.equal(canCopyDocumentLink({ status: "ready", access }, true), true);
  }
});
test("UI public Copy remains available independently of private settings and unfinished files expose no link", () => {
  for (const capability of [undefined, false, true]) {
    assert.equal(canCopyDocumentLink({ status: "ready", access: "public" }, capability), true);
    for (const status of ["queued", "running", "uploading", "failed", "cancelled"] as const)
      for (const access of ["public", "private"] as const)
        assert.equal(canCopyDocumentLink({ status, access }, capability), false);
  }
});
