import { open, type Particle } from "../particle";
import { Toasts } from "../parts/toasts";
import { Dialogs } from "./Dialogs";
import { EditorScreen } from "./EditorScreen";
import { projects, workflows } from "./mock";
import { ApprovalsPage, CredentialsPage, RunsPage } from "./OtherPages";
import { RunScreen } from "./RunScreen";
import { pathOf, root, Shell, wayTo } from "./Shell";
import type { Query, ScreenProps } from "./types";
import { WorkflowsPage } from "./WorkflowsPage";

function View({ path }: { path: string }) {
  const [page = "", search = ""] = path.split("?");
  const query = new URLSearchParams(search);
  const now: Query = { state: query.get("state"), dialog: query.get("dialog"), tab: query.get("tab"), item: query.get("item") };
  const props: ScreenProps = {
    ...now,
    go: (change) => {
      const next = Object.entries({ ...now, ...change }).filter((e): e is [string, string] => !!e[1]);
      open(page + (next.length ? `?${new URLSearchParams(next)}` : ""));
    },
  };
  const [, , place, id, part, inside] = page.split("/");
  const folder = place === "p" ? inside : undefined;
  // The first one opens first. In the editor, it is the one of the workflow.
  const project = (place === "p" ? id : workflows.find((w) => place === "w" && w.id === id)?.project) ?? projects[0]!.id;
  // Each state starts anew; a dialog, a tab or a step leaves the page behind it as it is.
  const key = `${page} ${now.state}`;
  const dialogs = <Dialogs {...props} workflow={place === "w" ? id : undefined} project={project} folder={folder} />;
  if (place === "w" && part === "runs")
    return (
      <RunScreen key={`${id} ${now.state}`} workflow={id ?? ""} run={inside} {...props}>
        {dialogs}
      </RunScreen>
    );
  if (place === "w")
    return (
      <EditorScreen key={key} id={id ?? ""} {...props}>
        {dialogs}
      </EditorScreen>
    );
  const [Page, label] = place === "runs" ? [RunsPage, "Runs"] : place === "approvals" ? [ApprovalsPage, "Approvals"] : place === "credentials" ? [CredentialsPage, "Credentials"] : [];
  const none = now.state === "no-projects";
  return (
    <Shell active={Page ? page : pathOf(project)} way={Page ? [{ label }] : none ? [{ label: "Projects" }] : wayTo(project, folder)} none={none} go={props.go}>
      {Page ? <Page key={key} {...props} /> : <WorkflowsPage key={key} project={project} folder={folder} {...props} />}
      {dialogs}
    </Shell>
  );
}

const group = (group: string, base: string, screens: [path: string, label: string][]) => screens.map(([path, label]) => ({ path: `${root}${base}${path}`, label, group }));
export const kinetic: Particle = {
  id: "kinetic",
  name: "Kinetic",
  View: ({ path }) => (
    <Toasts>
      <View path={path} />
    </Toasts>
  ),
  screens: [
    ...group("Projects", "", [
      ["", "First project"],
      ["/p/platform", "With folders"],
      ["/p/platform/f/releases", "In a folder"],
      ["/p/platform/f/integrations", "Folder in a folder"],
      ["/p/hiring", "No workflow yet"],
      ["/p/support/f/templates", "Empty folder"],
      ["/p/platform?state=found", "Search in the project"],
      ["/p/platform?state=nothing", "Search finds nothing"],
      ["?state=no-projects", "No project yet"],
      ["?state=loading", "Loading"],
      ["?state=error", "Failed"],
      ["?state=missing", "Does not exist"],
      ["?dialog=new-project", "New project"],
      ["?dialog=project&item=support", "Name and space"],
      ["?dialog=delete-project&item=support", "Delete a project"],
      ["?dialog=folder", "New folder"],
      ["?dialog=rename-folder&item=phone", "Rename a folder"],
      ["?dialog=delete-folder&item=phone", "Delete a folder"],
    ]),
    ...group("Workflows", "/p/platform/f/releases", [
      ["?dialog=new", "New workflow"],
      ["?dialog=name&item=release-check", "Name and place"],
      ["?dialog=template&item=release-check", "Save as template"],
      ["?dialog=delete&item=release-check", "Delete a workflow"],
      ["?dialog=keys", "Keys"],
    ]),
    ...group("Editor", "/w", [
      ["/support-mail", "Workflow"],
      ["/release-check", "With a loop and three triggers"],
      ["/weekly", "Empty"],
      ["/support-mail?state=problems", "Things to solve"],
      ["/support-mail?state=running", "Draft is running"],
      ["/support-mail?state=pinned&item=sort&tab=result", "Pinned data"],
      ["/support-mail?state=conflict", "Changed by somebody else"],
      ["/support-mail?state=offline", "Offline"],
      ["/issues", "Switched off after failures"],
      ["/support-mail?state=loading", "Loading"],
      ["/support-mail?state=missing", "Does not exist"],
    ]),
    ...group("Triggers", "/w", [
      ["/support-mail?item=mail", "Event"],
      ["/release-check?item=night", "Schedule"],
      ["/release-check?item=hook", "Webhook"],
      ["/release-check?item=hand", "By hand"],
      ["/release-check?item=hook&dialog=address", "New address"],
    ]),
    ...group("Steps", "/w", [
      ["/support-mail?item=ticket", "Action"],
      ["/release-check?item=releases", "Request"],
      ["/release-check?item=summary", "Code"],
      ["/release-check?item=summary&dialog=code", "Code, large"],
      ["/release-check?item=build", "Command"],
      ["/support-mail?item=sort", "Ask a model"],
      ["/support-mail?item=draft", "Agent"],
      ["/release-check?item=any_new", "If"],
      ["/support-mail?item=kind", "Switch"],
      ["/release-check?item=each", "For each"],
      ["/release-check?item=gather", "Merge"],
      ["/release-check?item=quiet", "Wait"],
      ["/support-mail?item=check", "Approval"],
      ["/release-check?item=deploy", "Start a workflow"],
      ["/release-check?item=report", "Set values"],
      ["/release-check?item=give_up", "Fail"],
      ["/support-mail?item=draft&tab=result", "Last result"],
      ["/support-mail?state=problems&item=sort", "With a problem"],
    ]),
    ...group("Editor dialogs", "/w/support-mail", [
      ["?dialog=step", "Add a step"],
      ["?dialog=trigger", "Add a trigger"],
      ["?dialog=input", "Run the draft"],
      ["?dialog=publish", "Publish"],
      ["?state=problems&dialog=publish", "Cannot be published"],
      ["?dialog=versions", "Versions"],
      ["?dialog=rules", "Settings"],
      ["?item=sort&tab=result&dialog=pin", "Pin data"],
    ]),
    ...group("All runs", "/runs", [
      ["", "Of all projects"],
      ["?item=2", "Second page"],
      ["?state=empty", "No run yet"],
      ["?state=nothing", "Filter finds nothing"],
      ["?state=loading", "Loading"],
      ["?state=error", "Failed"],
    ]),
    ...group("Runs of a workflow", "/w", [
      ["/support-mail/runs", "History"],
      ["/support-mail/runs/r-done?tab=steps", "Steps of a run"],
      ["/support-mail/runs/r-done?item=draft", "What an agent did"],
      ["/release-check/runs/r-run", "Running"],
      ["/support-mail/runs/r-wait?item=check", "Waits for an approval"],
      ["/release-check/runs/r-fail", "Failed"],
      ["/support-mail/runs/r-stop", "Stopped"],
      ["/release-check/runs/r-line", "In line"],
      ["/weekly/runs", "Has not run yet"],
      ["/support-mail/runs/r-done?tab=canvas", "Canvas on a phone"],
      ["/support-mail/runs/r-done?dialog=again", "Run again"],
      ["/release-check/runs/r-fail?dialog=go-on", "Go on from the failed step"],
      ["/support-mail/runs?state=loading", "Loading"],
      ["/support-mail/runs/r-done?state=missing", "Does not exist"],
    ]),
    ...group("Approvals", "/approvals", [
      ["", "Waiting and answered"],
      ["?state=none", "Nothing waits"],
      ["?state=empty", "Nothing yet"],
      ["?state=refused", "Notices are not allowed"],
      ["?state=loading", "Loading"],
      ["?state=error", "Failed"],
    ]),
    ...group("Credentials", "/credentials", [
      ["", "All credentials"],
      ["?state=empty", "No credentials yet"],
      ["?state=loading", "Loading"],
      ["?state=error", "Failed"],
      ["?dialog=new-credential", "New credential"],
      ["?dialog=credential", "Change a credential"],
      ["?dialog=delete-credential", "Delete a credential"],
    ]),
  ],
};

