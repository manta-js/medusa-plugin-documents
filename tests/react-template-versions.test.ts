import assert from "node:assert/strict";
import { test } from "node:test";
import { createReactPdfProvider } from "../src/providers/react-pdf";

test("React PDF selects an explicitly registered template revision", () => {
  const provider = createReactPdfProvider({
    templates: {
      catalogue: {
        "1": {
          modulePath: "/trusted/catalogue-v1.mjs",
          rendererModulePath: "/trusted/renderer.mjs",
        },
        "2": {
          modulePath: "/trusted/catalogue-v2.mjs",
          rendererModulePath: "/trusted/renderer.mjs",
        },
      },
    },
  });
  provider.validate!({
    templateRef: "catalogue",
    templateVersion: "1",
    data: {},
  });
  provider.validate!({
    templateRef: "catalogue",
    templateVersion: "2",
    data: {},
  });
  assert.throws(
    () =>
      provider.validate!({
        templateRef: "catalogue",
        templateVersion: "missing",
      }),
    /revision/i,
  );
  assert.throws(
    () => provider.validate!({ templateRef: "catalogue" }),
    /revision/i,
  );
  assert.throws(
    () =>
      provider.validate!({ templateRef: "constructor", templateVersion: "1" }),
    /registration/i,
  );
});

test("legacy React PDF registrations still work and trusted options are snapshotted", () => {
  const templates = {
    legacy: {
      modulePath: "/trusted/original.mjs",
      rendererModulePath: "/trusted/renderer.mjs",
    },
  };
  const provider = createReactPdfProvider({ templates });
  templates.legacy.modulePath = "untrusted-relative.mjs";
  provider.validate!({ templateRef: "legacy", data: {} });
});
