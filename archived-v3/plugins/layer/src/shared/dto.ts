// Request/response DTOs for the agent-facing builders (diagram / erd / process / mermaid / layout).
// Pure types — decoded server-side by Effect `Schema` in `src/server/domain.ts`; the shapes mirror the
// legacy app's Zod schemas (including defaults) so agent payloads keep working unchanged.
import type { Cardinality, Op, Item, EdgeKind } from "../shared/model.js";

const key = { maxLength: 100, minLength: 1 } as const;

export type Direction = "LR" | "TB" | "RL" | "BT";
export type BuildMode = "merge" | "replace";

export interface DiagramGroup {
  key: string;
  title?: string;
  /** Group style id, e.g. "aws-vpc", "aws-subnet-private", "gcp-project", "boundary", "plain" */
  style?: string;
  /** Key of the enclosing group */
  parent?: string;
  icon?: string;
}

export interface DiagramNode {
  key: string;
  label: string;
  sublabel?: string;
  /** Shape id, e.g. "rounded", "cylinder", "decision", "terminator", "person" */
  shape?: string;
  pack?: string;
  /** Icon id ("logos:aws-lambda") or a phrase ("aws lambda") that is resolved for you */
  icon?: string;
  /** Key of the enclosing group */
  parent?: string;
  fill?: string;
  stroke?: string;
}

export interface DiagramEdge {
  key?: string;
  from: string;
  to: string;
  label?: string;
  /** Numbered badge for data-flow order */
  step?: number;
  kind?: EdgeKind;
  routing?: "orthogonal" | "straight" | "bezier";
  dashed?: boolean;
  bidirectional?: boolean;
}

export interface DiagramRequest {
  /** merge: create or update items by key. replace: wipe the board first. */
  mode: BuildMode;
  direction: Direction;
  /** Undo-step label shown to the human */
  label?: string;
  /** Also move items the human has positioned by hand */
  relayout?: boolean;
  origin?: { x: number; y: number };
  groups: DiagramGroup[];
  nodes: DiagramNode[];
  edges: DiagramEdge[];
}

export interface ErdColumn {
  name: string;
  type?: string;
  pk?: boolean;
  /** "entityKey.columnName" this column references */
  fk?: string;
  nullable?: boolean;
  unique?: boolean;
}
export interface ErdEntity {
  key: string;
  name?: string;
  columns: ErdColumn[];
  color?: string;
}
export interface ErdRelation {
  /** "entityKey.column" (the many / referencing side) */
  from: string;
  /** "entityKey.column" (the one / referenced side) */
  to: string;
  label?: string;
  cardinality?: { from?: Cardinality; to?: Cardinality };
}
export interface ErdRequest {
  mode: BuildMode;
  direction: Direction;
  label?: string;
  relayout?: boolean;
  origin?: { x: number; y: number };
  entities: ErdEntity[];
  /** Extra relations; column `fk` references are turned into relations automatically */
  relations: ErdRelation[];
}

export interface ProcessStep {
  key: string;
  lane: string;
  label: string;
  /** Flowchart or BPMN shape id: process, decision, terminator, task, start-event, end-event, gateway-exclusive, … */
  shape?: string;
  pack?: string;
}
export interface ProcessFlow {
  from: string;
  to: string;
  label?: string;
}
export interface ProcessRequest {
  mode: BuildMode;
  label?: string;
  origin?: { x: number; y: number };
  /** Pool title */
  title?: string;
  lanes: { key: string; title?: string }[];
  steps: ProcessStep[];
  flows: ProcessFlow[];
}

export interface MermaidRequest {
  source: string;
  mode: BuildMode;
  direction?: Direction;
  label?: string;
  origin?: { x: number; y: number };
}

export interface LayoutRequest {
  direction: Direction;
  /** Only re-layout the children of this group */
  groupId?: string;
  includePinned: boolean;
  label?: string;
}

export interface BuildResult {
  seq: number;
  batchId: string;
  keyToId: Record<string, string>;
  created: number;
  updated: number;
  deleted: number;
  warnings: string[];
  items?: Item[];
  /** Ops that revert this batch (what the human's Undo applies) */
  inverse?: Op[];
}

export { key };

