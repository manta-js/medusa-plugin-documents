import { strict as assert } from "node:assert";
import { test } from "node:test";
import { statusPresentation, progressDescription, generationProgress, isDocumentActive } from "../src/admin/lib/document-display";

test("document states use distinct native badge colors and human labels", () => {
  assert.deepEqual(statusPresentation({ status: "failed" }), { label: "Failed", color: "red" });
  assert.equal(statusPresentation({ status: "running" }).color, "blue");
  assert.equal(statusPresentation({ status: "ready" }).color, "green");
  assert.equal(statusPresentation({ status: "running", cancel_requested: true }).label, "Cancelling");
});

test("progress never implies that provider units are documents or sheets", () => {
  assert.equal(progressDescription({ status: "ready", progress: { completed: 6, total: 6 } }), "File available for download");
  assert.equal(progressDescription({ status: "queued", progress: { completed: 6, total: 6 } }), "Waiting for a worker");
  assert.equal(progressDescription({ status: "running", progress: { completed: 3, total: 6 } }), "Generating file (50%)");
  assert.equal(progressDescription({ status: "uploading", progress: { completed: 1, total: 1 } }), "Saving file to storage");
  assert.equal(progressDescription({ status: "running", progress: { completed: 1 } }), "Generating file");
});


test("retry admission and cancellation have distinct live presentation", () => {
  const starting = { status: "failed", pending_action: "retry" as const, progress: { completed: 20, total: 20 } };
  assert.deepEqual(statusPresentation(starting), { label: "Starting", color: "blue" });
  assert.equal(isDocumentActive(starting), true);
  assert.equal(generationProgress(starting), null);
  assert.equal(progressDescription(starting), "Starting generation");
  assert.deepEqual(statusPresentation({ status: "running", pending_action: "cancel" }), { label: "Cancelling", color: "grey" });
  assert.deepEqual(statusPresentation({ status: "running", cancel_requested: true }), { label: "Cancelling", color: "grey" });
  assert.equal(isDocumentActive({ status: "ready" }), false);
  assert.equal(isDocumentActive({ status: "cancelled" }), false);
});

test("progress belongs to the current running generation, never a queue or completed file", () => {
  for (const status of ["queued", "uploading", "ready", "failed", "cancelled"])
    assert.equal(generationProgress({ status, progress: { completed: 6, total: 6 } }), null);
  assert.equal(generationProgress({ status: "running", progress: { completed: 2, total: 8 } }), 25);
  assert.equal(generationProgress({ status: "running", progress: { completed: 20, total: 8 } }), 100);
  assert.equal(generationProgress({ status: "running", progress: { completed: -1, total: 8 } }), 0);
  assert.equal(generationProgress({ status: "running", progress: { completed: 1, total: Infinity } }), null);
  assert.equal(generationProgress({ status: "running", progress: { completed: NaN, total: 8 } }), null);
  assert.equal(generationProgress({ status: "running", cancel_requested: true, progress: { completed: 2, total: 8 } }), null);
});
