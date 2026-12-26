import { SceneView, type Scene, type SceneChoice, type SceneMark, type SceneViewHandle } from "@twodb/blocks";
import { useMemo, type Ref } from "react";
import type { DiagramInfo, ThemeInfo } from "../api/layers.ts";
import { useColors } from "./colors.ts";

/** What is drawn of a diagram, which is all that a guest gets. */
export type Drawn = Pick<DiagramInfo, "id" | "key" | "title" | "text" | "x" | "y" | "width" | "height" | "svg" | "parts">;

export interface DrawingsProps {
  name: string;
  diagrams: Drawn[];
  theme: string;
  themes: ThemeInfo[];
  /** Another number puts the drawings back to where they are. */
  again?: number;
  chosen: SceneChoice | undefined;
  onChoose: (what: SceneChoice | undefined) => void;
  marks?: SceneMark[];
  onMark?: (mark: SceneMark) => void;
  onMove?: (id: string, x: number, y: number) => void;
  ref?: Ref<SceneViewHandle>;
}
/** The diagrams of a board in the colors of its theme. */
export function Drawings({ name, diagrams, theme, themes, again, ...rest }: DrawingsProps) {
  const colors = useColors({ board: { theme }, themes });
  const scenes = useMemo<Scene[]>(() => diagrams.map((d) => ({ id: d.id, title: d.title || d.key, x: d.x, y: d.y, width: d.width, height: d.height, svg: d.svg })), [diagrams, again]); // eslint-disable-line react-hooks/exhaustive-deps
  return <SceneView {...rest} label={`Diagrams of ${name}`} scenes={scenes} colors={Object.fromEntries(Object.entries(colors).map(([role, c]) => [`--layers-${role}`, c]))} ground={colors["paper"]!} ink={colors["ink"]!} />;
}
