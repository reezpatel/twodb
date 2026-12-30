import type { FolderInfo, Overview, ProjectInfo } from "../api/kinetic.ts";

export const projectPath = (project: string, folder?: string | null) => `/p/${project}${folder ? `/f/${folder}` : ""}`;
export const workflowPath = (workflow: string) => `/w/${workflow}`;
/** A run is always shown in its workflow. */
export const runPath = (run: { workflow: string; id: string }, step?: string) => `/w/${run.workflow}/runs/${run.id}${step ? `?step=${step}` : ""}`;

type Folders = Pick<FolderInfo, "id" | "parent" | "name">;
/** From the top of the project down to this folder. */
export function foldersTo<F extends Folders>(all: readonly F[], folder: string | null | undefined): F[] {
  const way: F[] = [];
  for (let at = all.find((f) => f.id === folder); at && !way.includes(at); at = all.find((f) => f.id === at?.parent)) way.unshift(at);
  return way;
}
export const folderName = (all: readonly Folders[], folder: string | null | undefined) => foldersTo(all, folder).map((f) => f.name).join(" / ");
/** Also what is in folders inside of it. */
export function countIn(s: { folders: readonly Folders[]; workflows: readonly { folder: string | null }[] }, folder: string): number {
  return s.workflows.filter((w) => foldersTo(s.folders, w.folder).some((f) => f.id === folder)).length;
}
/** All workflows for a list to choose from, by project. */
export const byProject = (s: Overview) => s.projects.map((p: ProjectInfo) => ({ label: p.name, options: s.workflows.filter((w) => w.project === p.id).map((w) => ({ value: w.id as string, label: w.name })) })).filter((g) => g.options.length);
