import { Button, EmptyState, Markdown, OpenRow, OpenRows, Stack, Text, type SceneChoice } from "@twodb/blocks";
import { FileText, Workflow } from "lucide-react";
import type { Drawn } from "./Drawings.tsx";

/** What an agent wrote beside the chosen diagram, or all diagrams to choose from. */
export function Texts<D extends Drawn>({ diagrams, diagram, onGo, onChoose, by }: { diagrams: D[]; diagram: D | undefined; onGo: (to: SceneChoice) => void; onChoose: (what: SceneChoice | undefined) => void; /** Who changed it last. */ by?: (d: D) => string }) {
  if (!diagrams.length) return <EmptyState icon={<FileText />} title="No diagrams yet" />;
  if (!diagram)
    return (
      <Stack gap="sm">
        <Text variant="muted">Choose a diagram to read about it.</Text>
        <OpenRows label="Diagrams">
          {diagrams.map((d) => (
            <OpenRow key={d.id} media={<Workflow />} title={d.title || d.key} onOpen={() => onGo({ scene: d.id })} />
          ))}
        </OpenRows>
      </Stack>
    );
  return (
    <Stack gap="md">
      <Stack gap="xs">
        <Text as="h2" variant="heading">
          {diagram.title || diagram.key}
        </Text>
        {by ? <Text variant="caption">{by(diagram)}</Text> : null}
      </Stack>
      {diagram.text.trim() ? <Markdown level={3}>{diagram.text}</Markdown> : <Text variant="muted">There is no text beside this diagram.{by ? " An agent can write one." : ""}</Text>}
      <Stack direction="row" gap="sm">
        <Button variant="secondary" size="sm" onClick={() => onGo({ scene: diagram.id })}>
          Show it
        </Button>
        <Button variant="ghost" size="sm" onClick={() => onChoose(undefined)}>
          All diagrams
        </Button>
      </Stack>
    </Stack>
  );
}
