export type StageStatus = "queued" | "running" | "passed" | "failed" | "skipped" | "canceled";
export interface PipelineLog { time: string; message: string; level?: "info" | "warning" | "error" }
export interface PipelineStage { id: string; name: string; kind?: "checkout" | "build" | "test" | "deploy"; status: StageStatus; durationMs?: number; logs: PipelineLog[] }

export function pipelineRunStatus(stages: PipelineStage[]): StageStatus {
  if (stages.some((stage) => stage.status === "failed")) return "failed";
  if (stages.some((stage) => stage.status === "canceled")) return "canceled";
  if (stages.some((stage) => stage.status === "running")) return "running";
  if (stages.some((stage) => stage.status === "queued") || !stages.length) return "queued";
  if (stages.every((stage) => stage.status === "skipped")) return "skipped";
  return "passed";
}

export function pipelineDuration(milliseconds: number): string {
  const safe = Math.max(0, milliseconds);
  return safe >= 60000 ? `${Math.floor(safe / 60000)}m ${Math.floor(safe % 60000 / 1000)}s` : `${(safe / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })}s`;
}

export interface PipelineStation { x: number; y: number; base: number[][]; roof: number[][] }
export function pipelineStations(count: number, width: number) {
  const columns = Math.max(1, Math.min(count, Math.floor((width - 16) / 120)));
  const rows = Math.ceil(count / columns);
  return {
    height: Math.max(142, rows * 128 + 14),
    nodes: Array.from({ length: count }, (_, index): PipelineStation => {
      const row = Math.floor(index / columns);
      const column = row % 2 ? columns - 1 - index % columns : index % columns;
      const x = (column + 0.5) * width / columns;
      const y = 72 + row * 128;
      const base = [[x, y - 18], [x + 28, y - 4], [x, y + 10], [x - 28, y - 4]];
      return { x, y, base, roof: base.map(([px, py]) => [px!, py! - 24]) };
    }),
  };
}
export const pipelinePoints = (vertices: number[][]) => vertices.map((point) => point.map((value) => value.toFixed(2)).join(",")).join(" ");
