/**
 * Document converter connector (Gotenberg = LibreOffice behind an HTTP API). One instance = one Gotenberg container
 * managed on one Dispatch runner, bound to 127.0.0.1 there. Like Browserless, toolkit never talks to the container
 * directly: every docker / curl call runs ON the runner through Dispatch `/exec`.
 *
 * `convert` moves files by S3 path only. Toolkit presigns a GET for the input key and a PUT for the output key; the
 * runner downloads the input, posts it to Gotenberg, and uploads the resulting PDF — no file bytes pass through toolkit
 * (or through the app that asked, e.g. Artisan). Office documents (docx/xlsx/pptx/odf/rtf, legacy doc/xls/ppt) → PDF.
 */
import { randomBytes } from "node:crypto";
import type { ConnectorTemplate, ConnectorHost, ConnectorRuntime, HealthResult } from "./types.js";
import { runnerExec as sharedRunnerExec } from "./runner-exec.js";

const DEFAULT_IMAGE = "gotenberg/gotenberg:8";
const DEFAULT_PORT = "3310";
/** Extensions LibreOffice can turn into a PDF. Anything else is refused before it reaches the container. */
export const CONVERTIBLE_EXTENSIONS = ["docx", "doc", "xlsx", "xls", "pptx", "ppt", "odt", "ods", "odp", "rtf"] as const;
const CONVERT_TIMEOUT_S = 180;

export class DocConverterError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Run a shell command on the runner, reporting failures as DocConverterError. */
const runnerExec = (host: ConnectorHost | undefined, runner: string, command: string, env: Record<string, string> = {}, timeoutMs = 60_000) =>
  sharedRunnerExec(host, runner, command, env, timeoutMs, DocConverterError);

interface Resolved {
  runner: string;
  key: string;
  port: string;
  image: string;
  container: string;
}

function resolve(config: Record<string, string>): Resolved {
  const runner = config.runner?.trim();
  if (!runner) throw new DocConverterError("select a runner", 400);
  const key = config.instanceKey?.trim();
  if (!key) throw new DocConverterError("instance is not initialised — save it once to generate its key", 400);
  if (!/^[a-z0-9-]{3,32}$/.test(key)) throw new DocConverterError("instance key must be 3–32 chars of a-z, 0-9, -", 400);
  const port = config.port?.trim() || DEFAULT_PORT;
  if (!/^\d+$/.test(port) || Number(port) < 1024 || Number(port) > 65535) throw new DocConverterError("port must be 1024–65535", 400);
  const image = config.image?.trim() || DEFAULT_IMAGE;
  if (!/^[a-zA-Z0-9][\w./:@-]*$/.test(image)) throw new DocConverterError("invalid image name", 400);
  return { runner, key, port, image, container: `twodb-docconv-${key}` };
}

const ENSURE_SCRIPT = `
N="$DC_NAME"
command -v docker >/dev/null 2>&1 || { echo "ERR docker is not installed on this runner (or not on its PATH: $PATH)"; exit 3; }
docker info >/dev/null 2>&1 || { echo "ERR cannot reach the docker daemon as $(id -un): is dockerd running and is this user in the docker group?"; exit 3; }
st=$(docker inspect -f '{{.State.Status}}|{{.Config.Image}}' "$N" 2>/dev/null || echo "missing|")
state=\${st%%|*}; img=\${st#*|}
if [ "$state" != missing ] && [ "$img" != "$DC_IMAGE" ]; then docker rm -f "$N" >/dev/null 2>&1; state=missing; fi
if [ "$state" = missing ]; then
  docker run -d --name "$N" --restart unless-stopped -p "127.0.0.1:$DC_PORT:3000" "$DC_IMAGE" >/dev/null 2>/tmp/$N.err \\
    || { echo "ERR docker run failed: $(tail -c 300 /tmp/$N.err | tr '\\n' ' ')"; exit 4; }
elif [ "$state" != running ]; then
  docker start "$N" >/dev/null 2>&1 || { echo "ERR docker start failed"; exit 4; }
fi
for i in $(seq 1 90); do
  curl -fs -o /dev/null "http://127.0.0.1:$DC_PORT/health" && { echo OK; exit 0; }
  sleep 1
done
echo "ERR container started but Gotenberg did not answer on 127.0.0.1:$DC_PORT within 90s"; exit 5
`;

/** Download → convert → upload, all on the runner. URLs arrive in env (they carry signatures), never in the command text. */
const CONVERT_SCRIPT = `
d=$(mktemp -d) || { echo "ERR no temp dir"; exit 6; }
trap 'rm -rf "$d"' EXIT
curl -fsS -m 300 -o "$d/$DC_FILE" "$DC_IN_URL" 2>"$d/err" || { echo "ERR could not download the input: $(head -c 200 "$d/err")"; exit 6; }
code=$(curl -sS -m ${CONVERT_TIMEOUT_S} -o "$d/out.pdf" -w '%{http_code}' -F "files=@$d/$DC_FILE" "http://127.0.0.1:$DC_PORT/forms/libreoffice/convert" 2>"$d/err") || { echo "ERR converter unreachable: $(head -c 200 "$d/err")"; exit 7; }
[ "$code" = 200 ] || { echo "ERR conversion failed (HTTP $code): $(head -c 300 "$d/out.pdf" | tr '\\n' ' ')"; exit 8; }
head -c 4 "$d/out.pdf" | grep -q '%PDF' || { echo "ERR converter returned something that is not a PDF"; exit 8; }
curl -fsS -m 300 -X PUT -H 'content-type: application/pdf' -T "$d/out.pdf" "$DC_OUT_URL" >/dev/null 2>"$d/err" || { echo "ERR could not upload the PDF: $(head -c 200 "$d/err")"; exit 9; }
echo "OK $(wc -c < "$d/out.pdf" | tr -d ' ')"
`;

const lastLine = (s: string) => s.trim().split("\n").filter(Boolean).pop() ?? "";

async function ensureRunning(host: ConnectorHost | undefined, r: Resolved): Promise<void> {
  const out = await runnerExec(host, r.runner, ENSURE_SCRIPT, { DC_NAME: r.container, DC_PORT: r.port, DC_IMAGE: r.image }, 10 * 60_000); // first run pulls ~1 GB
  const line = lastLine(out.stdout);
  if (out.exitCode !== 0 || !line.startsWith("OK")) {
    throw new DocConverterError(
      line.startsWith("ERR ") ? line.slice(4) : `could not start the converter (exit ${out.exitCode}): ${(out.stderr || out.stdout).slice(-300)}`,
      502,
    );
  }
}

/** A relative bucket key without dot segments (the gateway re-validates; this fails early with a clear message). */
function cleanKey(v: unknown, what: string): string {
  const key = String(v ?? "").trim();
  if (!key || key.startsWith("/") || key.split("/").some((s) => s === ".." || s === ".") || /[\x00-\x1f]/.test(key)) {
    throw new DocConverterError(`${what} must be a relative storage key without dot segments`, 400);
  }
  return key;
}

export const docConverterTemplate: ConnectorTemplate = {
  id: "doc-converter",
  name: "Document converter",
  description:
    "Converts Office documents (Word, Excel, PowerPoint, OpenDocument, RTF) to PDF with Gotenberg (LibreOffice) in Docker on a Dispatch runner. Files move by storage key only: the runner downloads the input and uploads the PDF through presigned URLs.",
  icon: "file-text",
  fields: [
    {
      key: "runner",
      label: "Runner",
      type: "select",
      required: true,
      help: "The Dispatch runner that hosts the Docker container. It needs Docker, and the runner user must be allowed to use it.",
      emptyHelp: "No runner is online. Enroll one in Dispatch first.",
    },
    {
      key: "port",
      label: "Port on the runner",
      optional: true,
      placeholder: DEFAULT_PORT,
      help: "Bound to 127.0.0.1 on the runner only. Change it when several converters share a runner.",
    },
    { key: "image", label: "Docker image", optional: true, placeholder: DEFAULT_IMAGE },
    {
      key: "instanceKey",
      label: "Container key",
      optional: true,
      placeholder: "Generated automatically",
      help: "Names the container (twodb-docconv-<key>). Generated on first save.",
    },
  ],
  commands: [
    {
      name: "start",
      description: "Start (or recreate after an image change) the converter container on the runner and mark the instance running.",
      params: {},
    },
    { name: "stop", description: "Stop the converter container.", params: {} },
    { name: "status", description: "Container state on the runner.", params: {} },
    {
      name: "convert",
      description: `Convert an Office document (${CONVERTIBLE_EXTENSIONS.join(", ")}) to PDF. Both paths are storage keys of the install's bucket: the input must exist, the PDF is written to outputKey.`,
      params: {
        key: { type: "string", description: "Storage key of the input file; its extension decides the format.", required: true },
        outputKey: { type: "string", description: "Storage key to write the PDF to (must end in .pdf).", required: true },
        inUrl: { type: "string", description: "Optional presigned GET URL for the input (another plugin's object, e.g. Decode). Skips toolkit's own presign of `key`." },
        outUrl: { type: "string", description: "Optional presigned PUT URL for the PDF output (paired with inUrl)." },
      },
    },
  ],
  broadcasts: [],

  prepareConfig(config) {
    const next = { ...config };
    if (!next.instanceKey?.trim()) next.instanceKey = randomBytes(4).toString("hex");
    if (!next.port?.trim()) next.port = DEFAULT_PORT;
    return next;
  },

  async fieldOptions(key, host) {
    if (key !== "runner") return [];
    const rows = (await host.bridge("dispatch", "runners.list", {})) as Array<{ name: string; status: string }>;
    if (!Array.isArray(rows)) throw new Error("dispatch runners.list returned no list");
    return rows.filter((r) => r.status === "online").map((r) => ({ value: r.name, label: r.name }));
  },

  async healthCheck(config, host): Promise<HealthResult> {
    const r = resolve(config);
    if (!host) return { status: "ok" };
    await ensureRunning(host, r);
    return { status: "running" };
  },

  async execute(command, params, rt: ConnectorRuntime) {
    const r = resolve(rt.config);
    const host = rt.host;

    if (command === "start") {
      await ensureRunning(host, r);
      await rt.setStatus("running", null);
      return { state: "running", container: r.container, runner: r.runner };
    }

    if (command === "stop") {
      const out = await runnerExec(
        host,
        r.runner,
        `docker stop "$DC_NAME" >/dev/null 2>&1; docker inspect -f '{{.State.Status}}' "$DC_NAME" 2>/dev/null || echo missing`,
        { DC_NAME: r.container },
      );
      await rt.setStatus("stopped", null);
      return { state: lastLine(out.stdout), container: r.container, runner: r.runner };
    }

    if (command === "status") {
      const out = await runnerExec(host, r.runner, `docker inspect -f '{{.State.Status}}' "$DC_NAME" 2>/dev/null || echo missing`, { DC_NAME: r.container });
      const state = lastLine(out.stdout) || "missing";
      await rt.setStatus(state === "running" ? "running" : "stopped", state === "running" ? null : `container is ${state}`);
      return { state, container: r.container, runner: r.runner, port: Number(r.port) };
    }

    if (command === "convert") {
      if (!host) throw new DocConverterError("platform not connected", 503);
      const inKey = cleanKey(params.key, "key");
      const outKey = cleanKey(params.outputKey, "outputKey");
      if (!/\.pdf$/i.test(outKey)) throw new DocConverterError("outputKey must end in .pdf", 400);
      const ext = (inKey.split("/").pop() ?? "").split(".").pop()?.toLowerCase() ?? "";
      if (!(CONVERTIBLE_EXTENSIONS as readonly string[]).includes(ext)) {
        throw new DocConverterError(`cannot convert ".${ext}" — supported: ${CONVERTIBLE_EXTENSIONS.join(", ")}`, 400);
      }
      // A caller plugin (Decode) owns the objects: it passes its own presigned URLs instead of toolkit-keyspace keys.
      const callerUrls = typeof params.inUrl === "string" && typeof params.outUrl === "string" && /^https?:\/\//.test(params.inUrl) && /^https?:\/\//.test(params.outUrl);
      const [get, put] = callerUrls
        ? [{ key: inKey, url: params.inUrl as string }, { key: outKey, url: params.outUrl as string }]
        : await host.presign([
            { method: "GET", key: inKey, expiresIn: 3600 },
            { method: "PUT", key: outKey, expiresIn: 3600, contentType: "application/pdf" },
          ]);
      if (!get || !put) throw new DocConverterError("could not presign the storage keys", 502);
      await ensureRunning(host, r);
      const out = await runnerExec(
        host,
        r.runner,
        CONVERT_SCRIPT,
        {
          DC_PORT: r.port,
          DC_FILE: `input.${ext}`,
          DC_IN_URL: get.url,
          DC_OUT_URL: put.url,
        },
        (CONVERT_TIMEOUT_S + 700) * 1000,
      );
      const line = lastLine(out.stdout);
      if (out.exitCode !== 0 || !line.startsWith("OK")) {
        throw new DocConverterError(
          line.startsWith("ERR ") ? line.slice(4) : `conversion failed (exit ${out.exitCode}): ${(out.stderr || out.stdout).slice(-300)}`,
          502,
        );
      }
      return { outputKey: outKey, size: Number(line.slice(3)) || null, contentType: "application/pdf" };
    }

    throw new DocConverterError(`unknown converter command "${command}"`, 404);
  },
};
