import assert from "node:assert/strict";
import { test } from "node:test";
import { docConverterTemplate } from "./doc-converter.js";
import type { ConnectorHost, ConnectorRuntime } from "./types.js";

interface ExecCall {
  runnerId: string;
  command: string;
  env: Record<string, string>;
}

function fakeRuntime(config: Record<string, string>, respond: (c: ExecCall) => { exitCode?: number; stdout?: string; stderr?: string }) {
  const execs: ExecCall[] = [];
  const presigned: Array<Array<{ method: string; key: string; contentType?: string }>> = [];
  const host = {
    workspaceId: "w",
    instanceId: "i",
    async bridge(target: string, method: string, payload: unknown) {
      assert.equal(target, "dispatch");
      assert.equal(method, "exec.run");
      const call = payload as ExecCall;
      execs.push(call);
      const r = respond(call);
      return { exitCode: r.exitCode ?? 0, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
    },
    async presign(ops: Array<{ method: string; key: string; contentType?: string }>) {
      presigned.push(ops);
      return ops.map((o) => ({ key: o.key, url: `https://s3.example/${o.method}/${o.key}?sig=1` }));
    },
  } as unknown as ConnectorHost;
  const rt: ConnectorRuntime = {
    config,
    host,
    async getState() {
      return null;
    },
    async setState() {},
    async emit() {},
    log() {},
    async setStatus() {},
  };
  return { rt, execs, presigned };
}

let base: Record<string, string>;
test.before(async () => {
  base = (await docConverterTemplate.prepareConfig!({ runner: "home" })) as Record<string, string>;
});
const ok = (c: ExecCall) => (c.command.includes("docker run") ? { stdout: "OK\n" } : { stdout: "OK 1234\n" });

test("prepareConfig generates a key and default port once", async () => {
  assert.match(base.instanceKey!, /^[0-9a-f]{8}$/);
  assert.equal(base.port, "3310");
  assert.equal(((await docConverterTemplate.prepareConfig!({ ...base })) as Record<string, string>).instanceKey, base.instanceKey);
});

test("convert presigns GET input + PUT pdf output and passes the urls in env, not in the command", async () => {
  const { rt, execs, presigned } = fakeRuntime(base, ok);
  const out = (await docConverterTemplate.execute(
    "convert",
    { key: "artisan/uploads/w/s/a-report.docx", outputKey: "artisan/uploads/w/s/a-report.pdf" },
    rt,
  )) as { outputKey: string; size: number };
  assert.deepEqual(out, { outputKey: "artisan/uploads/w/s/a-report.pdf", size: 1234, contentType: "application/pdf" });
  assert.deepEqual(
    presigned[0]!.map((o) => [o.method, o.key, o.contentType]),
    [
      ["GET", "artisan/uploads/w/s/a-report.docx", undefined],
      ["PUT", "artisan/uploads/w/s/a-report.pdf", "application/pdf"],
    ],
  );
  const conv = execs.at(-1)!;
  assert.match(conv.env.DC_IN_URL!, /GET\/artisan\/uploads/);
  assert.match(conv.env.DC_OUT_URL!, /PUT\/artisan\/uploads/);
  assert.equal(conv.env.DC_FILE, "input.docx");
  assert.ok(!conv.command.includes("https://"), "signed urls must not appear in the command text");
});

test("convert rejects unsupported extensions, traversal and non-pdf outputs before touching the runner", async () => {
  const { rt, execs } = fakeRuntime(base, ok);
  await assert.rejects(docConverterTemplate.execute("convert", { key: "a/b.exe", outputKey: "a/b.pdf" }, rt), /cannot convert/);
  await assert.rejects(docConverterTemplate.execute("convert", { key: "../b.docx", outputKey: "a/b.pdf" }, rt), /relative storage key/);
  await assert.rejects(docConverterTemplate.execute("convert", { key: "a/b.docx", outputKey: "a/b.txt" }, rt), /must end in .pdf/);
  assert.equal(execs.length, 0);
});

test("a failing conversion surfaces the runner's reason", async () => {
  const { rt } = fakeRuntime(base, (c) =>
    c.command.includes("docker run") ? { stdout: "OK\n" } : { exitCode: 8, stdout: "ERR conversion failed (HTTP 400): bad file\n" },
  );
  await assert.rejects(docConverterTemplate.execute("convert", { key: "a/b.docx", outputKey: "a/b.pdf" }, rt), /conversion failed \(HTTP 400\)/);
});

test("ensure failure (no docker) is reported", async () => {
  const { rt } = fakeRuntime(base, () => ({ exitCode: 3, stdout: "ERR docker is not installed on this runner\n" }));
  await assert.rejects(docConverterTemplate.execute("convert", { key: "a/b.docx", outputKey: "a/b.pdf" }, rt), /docker is not installed/);
});
