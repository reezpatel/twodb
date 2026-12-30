import assert from "node:assert/strict";
import test from "node:test";
const { pipelineDuration, pipelineRunStatus, pipelineStations } = await import("./pipeline.ts");
const stage = (status: "queued" | "running" | "passed" | "failed" | "skipped" | "canceled") => ({ id: status, name: status, status, logs: [] });

test("pipeline status prioritizes failure, cancellation, and running work", () => {
  assert.equal(pipelineRunStatus([]), "queued");
  assert.equal(pipelineRunStatus([stage("passed"), stage("failed"), stage("running")]), "failed");
  assert.equal(pipelineRunStatus([stage("passed"), stage("canceled")]), "canceled");
  assert.equal(pipelineRunStatus([stage("passed"), stage("running")]), "running");
  assert.equal(pipelineRunStatus([stage("passed"), stage("queued")]), "queued");
  assert.equal(pipelineRunStatus([stage("skipped")]), "skipped");
  assert.equal(pipelineRunStatus([stage("passed"), stage("skipped")]), "passed");
});

test("pipeline formats stage and run durations", () => {
  assert.equal(pipelineDuration(-10), "0s");
  assert.equal(pipelineDuration(2200), "2.2s");
  assert.equal(pipelineDuration(65300), "1m 5s");
});

test("pipeline wraps stations into serpentine rows and keeps geometry finite", () => {
  const wide = pipelineStations(4, 640);
  assert.equal(wide.nodes.length, 4);
  assert.equal(wide.nodes[0]?.x, 80);
  const narrow = pipelineStations(6, 240);
  assert.equal(narrow.height, 782);
  assert.ok(narrow.nodes.every((node) => node.roof.every((point) => point.every(Number.isFinite))));
  assert.equal(pipelineStations(0, 240).height, 142);
});
