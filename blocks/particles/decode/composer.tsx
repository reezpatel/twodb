import { SquareSlash } from "lucide-react";
import type { ComposerCommand, ComposerSource } from "../../src";
import { commands, found } from "./mock";

/** Decode's mock registry in the shared AIComposer data shape. */
export const composerCommands: ComposerCommand[] = commands.map((command) => ({
  id: command.name,
  name: command.name,
  description: command.description,
  icon: <SquareSlash />,
}));

export const composerSources: ComposerSource[] = found.map((path) => ({
  id: path,
  label: path,
  kind: "file",
  detail: path.split("/").slice(0, -1).join("/"),
  tokens: Math.max(240, path.length * 48),
}));

