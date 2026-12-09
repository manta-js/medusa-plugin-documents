import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCsvProvider } from "../src/providers/async-csv";
test("CSV consumes async rows, quotes cells and neutralizes spreadsheet formulas", async () => {
  const dir = await mkdtemp(join(tmpdir(), "documents-csv-"));
  try {
    const provider = createCsvProvider({
      source: async () => ({
        columns: ["Name", "Value"],
        rows: (async function* () {
          yield { values: ["a,b", "=1+1"] };
          yield { values: ['quote"', 2] };
        })(),
      }),
    });
    const result = await provider.generate({
      input: {},
      format: "csv",
      outputPath: join(dir, "out.csv"),
      workspacePath: dir,
      signal: new AbortController().signal,
      reportProgress: async () => {},
      saveCheckpoint: async () => {},
      checkpoint: null,
      container: {} as any,
      job_id: "j",
      attempt_id: "a",
    });
    assert.equal(
      await readFile(result.path!, "utf8"),
      `Name,Value\r\n"a,b",'=1+1\r\n"quote""",2\r\n`,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
