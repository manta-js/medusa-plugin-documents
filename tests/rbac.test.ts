import assert from "node:assert/strict";
import test from "node:test";
import { MedusaModule } from "@medusajs/framework/modules-sdk";
import config from "../src/api/middlewares";
const cases = [
  {
    path: "/admin/manta/documents",
    method: "GET",
    resource: "manta_document",
    operation: "read",
  },
  {
    path: "/admin/manta/documents",
    method: "POST",
    resource: "manta_document",
    operation: "create",
  },
  {
    path: "/ADMIN/MANTA/DOCUMENTS/doc_1/download",
    method: "GET",
    resource: "manta_document",
    operation: "read",
  },
  {
    path: "/ADMIN/MANTA/DOCUMENTS/doc_1/url",
    method: "GET",
    resource: "manta_document",
    operation: "read",
  },
  {
    path: "/admin/manta/documents/templates",
    method: "GET",
    resource: "manta_document_template",
    operation: "read",
  },
  {
    path: "/admin/manta/documents/templates",
    method: "POST",
    resource: "manta_document_template",
    operation: "create",
  },
  { path: "/admin/manta/documents/templates/preview", method: "POST", resource: "manta_document", operation: "create" },
];
function guardFor(entry: (typeof cases)[number]) {
  const handlers = config.routes
    .filter(
      (route) =>
        (route.matcher instanceof RegExp
          ? route.matcher.test(entry.path)
          : route.matcher === entry.path) &&
        (!route.methods || route.methods.includes(entry.method as never)),
    )
    .flatMap((route) => route.middlewares);
  return handlers.find((handler) =>
    (
      handler as { policies?: { resource: string; operation: string }[] }
    ).policies?.some(
      (policy) =>
        policy.resource === entry.resource &&
        policy.operation === entry.operation,
    ),
  ) as (req: any, res: any, next: () => void) => Promise<void>;
}
for (const entry of cases)
  test(`native document permission ${entry.operation} gates ${entry.path}`, async () => {
    const guard = guardFor(entry);
    assert.equal(typeof guard, "function");
    const original = MedusaModule.isInstalled;
    try {
      MedusaModule.isInstalled = () => true;
      const req: any = {
        auth_context: { actor_type: "user", actor_id: "user_limited" },
        rbac_context: {
          role_ids: ["role_limited"],
          permissions: ["unrelated:read"],
        },
      };
      await assert.rejects(
        guard(req, {}, () => {
          throw new Error("permission bypass");
        }),
        /permission|Forbidden/,
      );
      req.rbac_context.permissions = [`${entry.resource}:${entry.operation}`];
      let continued = false;
      await guard(req, {}, () => {
        continued = true;
      });
      assert.equal(continued, true);
    } finally {
      MedusaModule.isInstalled = original;
    }
  });
test("native authorize remains a no-op when RBAC is not installed", async () => {
  const guard = guardFor(cases[0]);
  assert.equal(typeof guard, "function");
  const original = MedusaModule.isInstalled;
  try {
    MedusaModule.isInstalled = () => false;
    let continued = false;
    await guard(
      { auth_context: { actor_type: "api-key", actor_id: "apk_test" } },
      {},
      () => {
        continued = true;
      },
    );
    assert.equal(continued, true);
  } finally {
    MedusaModule.isInstalled = original;
  }
});

test("policy setup creates only missing policies, repeats safely and never grants roles", async () => {
  const { createMedusaContainer } = await import("@medusajs/framework/utils");
  const { asValue } = await import("@medusajs/framework/awilix");
  const { default: setup } =
    await import("../src/migration-scripts/create-document-policies");
  await setup({ container: createMedusaContainer() } as never);
  const rows: any[] = [
    {
      id: "existing",
      key: "manta_document:read",
      resource: "manta_document",
      operation: "read",
    },
  ];
  const created: string[] = [];
  const container = createMedusaContainer();
  container.register({
    rbac: asValue({
      listRbacPolicies: async () => rows,
      createRbacPolicies: async (policies: any[]) =>
        policies.map((policy) => {
          assert.equal(
            rows.some((row) => row.key === policy.key),
            false,
          );
          created.push(policy.key);
          const row = { id: `policy_${rows.length}`, ...policy };
          rows.push(row);
          return row;
        }),
    }),
    logger: asValue({ info: () => {}, warn: () => {}, error: () => {} }),
  });
  await setup({ container } as never);
  assert.equal(rows.length, 8);
  assert.equal(created.length, 7);
  await setup({ container } as never);
  assert.equal(created.length, 7);
  assert.equal(created.includes("manta_document:read"), false);
});

test("a Company-scoped RBAC context cannot authorize the global document library", async () => {
  const route = config.routes.find(
    (route) =>
      route.matcher instanceof RegExp &&
      route.matcher.test("/admin/manta/documents") &&
      route.methods?.includes("GET"),
  );
  const scoped = route?.middlewares.find(
    (fn) => fn.name === "requireGlobalDocumentScope",
  );
  assert.equal(typeof scoped, "function");
  const original = MedusaModule.isInstalled;
  try {
    MedusaModule.isInstalled = () => true;
    assert.throws(
      () =>
        scoped!(
          {
            auth_context: { actor_id: "user_1", actor_type: "user" },
            rbac_context: { scope: { type: "company", id: "company_a" } },
          } as never,
          {} as never,
          () => {
            throw new Error("scoped permission bypass");
          },
        ),
      /unscoped|Global/,
    );
    MedusaModule.isInstalled = () => false;
    let continued = false;
    scoped!(
      {
        auth_context: { actor_id: "user_1", actor_type: "user" },
        rbac_context: { scope: { type: "company", id: "company_a" } },
      } as never,
      {} as never,
      () => {
        continued = true;
      },
    );
    assert.equal(continued, true);
  } finally {
    MedusaModule.isInstalled = original;
  }
});
test("native policy guards accept a permitted secret API key context", async () => {
  const guard = guardFor(cases[0]);
  const original = MedusaModule.isInstalled;
  try {
    MedusaModule.isInstalled = () => true;
    let continued = false;
    await guard(
      {
        auth_context: { actor_type: "api-key", actor_id: "apk_test" },
        rbac_context: {
          role_ids: ["role_global_documents"],
          permissions: ["manta_document:read"],
        },
      },
      {},
      () => {
        continued = true;
      },
    );
    assert.equal(continued, true);
  } finally {
    MedusaModule.isInstalled = original;
  }
});
