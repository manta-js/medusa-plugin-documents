import assert from "node:assert/strict";
import test from "node:test";
import { generateDocument } from "../src/lib/generate";

test("generation persists a private file and returns its durable reference", async () => {
  const calls: unknown[] = [];
  const row = { id: "doc_1", status: "generating" };
  const store = {
    find: async () => undefined,
    create: async (input: unknown) => {
      calls.push(input);
      return row;
    },
    update: async (input: unknown) => {
      Object.assign(row, input);
      return row;
    },
  };
  const result = await generateDocument(
    {
      store,
      files: {
        createFiles: async (input: unknown) => {
          calls.push(input);
          return { id: "file_1", url: "private" };
        },
        deleteFiles: async () => {},
      },
      renderer: {
        id: "test",
        formats: ["pdf"],
        generate: async () => Buffer.from("%PDF-tested"),
      },
      template: {
        handle: "proposal",
        version: 1,
        provider_id: "test",
        format: "pdf",
        definition: {},
        data_schema: {
          type: "object",
          required: ["title"],
          properties: { title: { type: "string" } },
        },
      },
    },
    {
      owner_scope: "company_A",
      source_ref: "offer_A",
      source_revision: "1",
      template_handle: "proposal",
      template_version: 1,
      format: "pdf",
      data: { title: "Bonjour" },
      idempotency_key: "request_1",
      filename: "proposal.pdf",
    },
  );
  assert.equal(result.file_id, "file_1");
  assert.equal(result.status, "ready");
  assert.equal((calls[1] as { access: string }).access, "private");
  assert.equal(result.url, undefined);
});

test("replay reuses a ready file and rejects changed content", async () => {
  let uploads = 0;
  let row: any;
  const ports: any = {
    store: {
      find: async () => row,
      create: async (data: any) => (row = { id: "doc_1", ...data }),
      update: async (data: any) => (row = { ...row, ...data }),
    },
    files: {
      createFiles: async () => {
        uploads++;
        return { id: "file_1", url: "private" };
      },
      deleteFiles: async () => {},
    },
    renderer: {
      id: "test",
      formats: ["pdf"],
      generate: async () => Buffer.from("%PDF-file"),
    },
    template: {
      handle: "proposal",
      version: 1,
      provider_id: "test",
      format: "pdf",
      definition: {},
      data_schema: {
        type: "object",
        properties: { title: { type: "string" } },
        required: ["title"],
      },
    },
  };
  const input: any = {
    owner_scope: "company_A",
    source_ref: "offer_A",
    source_revision: "1",
    template_handle: "proposal",
    template_version: 1,
    format: "pdf",
    data: { title: "Hello" },
    idempotency_key: "once",
    filename: "offer.pdf",
  };
  const first = await generateDocument(ports, input);
  const second = await generateDocument(ports, input);
  assert.equal(first.file_id, second.file_id);
  assert.equal(uploads, 1);
  await assert.rejects(
    generateDocument(ports, { ...input, data: { title: "Changed" } }),
    /different document input/,
  );
  assert.equal(uploads, 1);
});
test("invalid data is refused before creating a document or uploading", async () => {
  let creates = 0;
  await assert.rejects(
    generateDocument(
      {
        store: {
          find: async () => undefined,
          create: async () => {
            creates++;
            throw new Error("unexpected");
          },
          update: async () => {
            throw new Error("unexpected");
          },
        },
        files: {
          createFiles: async () => {
            throw new Error("unexpected");
          },
          deleteFiles: async () => {},
        },
        renderer: {
          id: "test",
          formats: ["pdf"],
          generate: async () => Buffer.from("x"),
        },
        template: {
          handle: "proposal",
          version: 1,
          provider_id: "test",
          format: "pdf",
          definition: {},
          data_schema: {
            type: "object",
            required: ["title"],
            properties: { title: { type: "string" } },
          },
        },
      },
      {
        owner_scope: "a",
        source_ref: "a",
        source_revision: "1",
        template_handle: "proposal",
        template_version: 1,
        format: "pdf",
        data: {},
        idempotency_key: "once",
        filename: "a.pdf",
      },
    ),
    /required/,
  );
  assert.equal(creates, 0);
});
test("failed persistence deletes the uploaded file and marks the document failed", async () => {
  let row: any;
  let deleted = "";
  let fail = true;
  const ports: any = {
    store: {
      find: async () => undefined,
      create: async (data: any) => (row = { id: "doc_1", ...data }),
      update: async (data: any) => {
        if (data.status === "ready" && fail) {
          fail = false;
          throw new Error("DB unavailable");
        }
        return (row = { ...row, ...data });
      },
    },
    files: {
      createFiles: async () => ({ id: "file_1", url: "private" }),
      deleteFiles: async (id: string) => {
        deleted = id;
      },
    },
    renderer: {
      id: "test",
      formats: ["pdf"],
      generate: async () => Buffer.from("PDF"),
    },
    template: {
      handle: "proposal",
      version: 1,
      provider_id: "test",
      format: "pdf",
      definition: {},
      data_schema: { type: "object" },
    },
  };
  await assert.rejects(
    generateDocument(ports, {
      owner_scope: "a",
      source_ref: "a",
      source_revision: "1",
      template_handle: "proposal",
      template_version: 1,
      format: "pdf",
      data: {},
      idempotency_key: "once",
      filename: "a.pdf",
    }),
    /DB unavailable/,
  );
  assert.equal(deleted, "file_1");
  assert.equal(row.status, "failed");
  assert.equal(row.file_id, null);
});

test("a custom non-PDF provider receives its own template and declares its MIME", async () => {
  let stored: any;
  const customTemplate: any = {
    handle: "thumbnail",
    version: 1,
    provider_id: "image-test",
    format: "png",
    definition: { canvas: { width: 20, height: 20 } },
    data_schema: {
      type: "object",
      properties: { caption: { type: "string" } },
    },
  };
  const result = await generateDocument(
    {
      template: customTemplate,
      renderer: {
        id: "image-test",
        formats: ["png"],
        mimeTypes: { png: "image/png" },
        generate: async (template, data) => {
          assert.deepEqual(template.definition, {
            canvas: { width: 20, height: 20 },
          });
          assert.equal(data.caption, "Sample");
          return Buffer.from("image-bytes");
        },
      },
      files: {
        createFiles: async (input) => {
          stored = input;
          return { id: "file_image", url: "private" };
        },
        deleteFiles: async () => {},
      },
      store: {
        find: async () => undefined,
        create: async (data) => ({ id: "doc_img", ...data }) as any,
        update: async (data) => ({ id: "doc_img", ...data }) as any,
      },
    },
    {
      owner_scope: "merchant:a",
      source_ref: "product:a",
      source_revision: "1",
      template_handle: "thumbnail",
      template_version: 1,
      format: "png",
      data: { caption: "Sample" },
      idempotency_key: "png1",
      filename: "sample.png",
    },
  );
  assert.equal(result.file_id, "file_image");
  assert.equal(stored.mimeType, "image/png");
});

for (const phase of ["render", "upload"] as const) {
  test(`lost generation lease during ${phase} prevents publication`, async () => {
    const controller = new AbortController();
    let row: any;
    let uploads = 0;
    const deleted: string[] = [];
    const ports: any = {
      signal: controller.signal,
      template: {
        handle: "proposal",
        version: 1,
        provider_id: "test",
        format: "pdf",
        definition: {},
        data_schema: { type: "object" },
      },
      renderer: {
        id: "test",
        formats: ["pdf"],
        generate: async () => {
          if (phase === "render") controller.abort();
          return Buffer.from("PDF");
        },
      },
      files: {
        createFiles: async () => {
          uploads++;
          if (phase === "upload") controller.abort();
          return { id: "old_file", url: "private" };
        },
        deleteFiles: async (id: string) => {
          deleted.push(id);
        },
      },
      store: {
        find: async () => undefined,
        create: async (data: any) => (row = { id: "doc", ...data }),
        update: async (data: any, expected: string) => {
          assert.equal(expected, row.attempt_id);
          return (row = { ...row, ...data });
        },
      },
    };
    await assert.rejects(
      generateDocument(ports, {
        owner_scope: "a",
        source_ref: "a",
        source_revision: "1",
        template_handle: "proposal",
        template_version: 1,
        format: "pdf",
        data: {},
        idempotency_key: "once",
        filename: "a.pdf",
      }),
      /lease lost/,
    );
    assert.equal(row.status, "failed");
    assert.equal(uploads, phase === "render" ? 0 : 1);
    assert.deepEqual(deleted, phase === "render" ? [] : ["old_file"]);
  });
}

test("a fenced stale worker cannot overwrite or delete a replacement attempt file", async () => {
  const controller = new AbortController();
  let row: any;
  const deleted: string[] = [];
  const ports: any = {
    signal: controller.signal,
    template: {
      handle: "proposal",
      version: 1,
      provider_id: "test",
      format: "pdf",
      definition: {},
      data_schema: { type: "object" },
    },
    renderer: {
      id: "test",
      formats: ["pdf"],
      generate: async () => Buffer.from("PDF"),
    },
    files: {
      createFiles: async () => {
        row = {
          ...row,
          attempt_id: "replacement",
          status: "ready",
          file_id: "replacement_file",
        };
        controller.abort();
        return { id: "old_file", url: "private" };
      },
      deleteFiles: async (id: string) => deleted.push(id),
    },
    store: {
      find: async () => undefined,
      create: async (data: any) => (row = { id: "doc", ...data }),
      update: async (data: any, expected: string) => {
        if (expected !== row.attempt_id) throw new Error("superseded");
        return (row = { ...row, ...data });
      },
    },
  };
  await assert.rejects(
    generateDocument(ports, {
      owner_scope: "a",
      source_ref: "a",
      source_revision: "1",
      template_handle: "proposal",
      template_version: 1,
      format: "pdf",
      data: {},
      idempotency_key: "once",
      filename: "a.pdf",
    }),
    /lease lost/,
  );
  assert.equal(row.status, "ready");
  assert.equal(row.file_id, "replacement_file");
  assert.deepEqual(deleted, ["old_file"]);
});
