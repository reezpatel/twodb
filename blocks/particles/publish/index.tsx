import { EmptyState } from "../../src";
import { open, type Particle } from "../particle";
import { ChannelsPage } from "./ChannelsPage";
import { ConfigPage } from "./ConfigPage";
import { DashboardPage } from "./DashboardPage";
import { DeployPage } from "./DeployPage";
import { DomainsPage } from "./DomainsPage";
import { OverviewPage } from "./OverviewPage";
import { ReleaseDetailsPage, ReleasesPage } from "./ReleasesPage";
import { SettingsPage } from "./SettingsPage";
import { Shell } from "./Shell";
import { Missing } from "./show";
import { sites } from "./mock";
import { UsagePage } from "./UsagePage";

function View({ path }: { path: string }) {
  const [page = "/publish", search = ""] = path.split("?");
  const query = new URLSearchParams(search);
  const state = query.get("state");
  const dialog = query.get("dialog");
  const onDialog = (next: string | null) => open(`${page}${next || state ? "?" : ""}${new URLSearchParams({ ...(state && { state }), ...(next && { dialog: next }) })}`);
  const match = page.match(/^\/publish\/sites\/([^/]+)(?:\/(.*))?$/);
  const id = match?.[1];
  const section = match?.[2] ?? "";
  const site = sites.find((item) => item.id === id);
  const props = { state, dialog, query, onDialog };
  let content;
  if (page === "/publish" || page === "/publish/") content = <OverviewPage {...props} />;
  else if (match && !site) content = <Missing />;
  else if (match && !section) content = <DashboardPage {...props} />;
  else if (section === "deploy") content = <DeployPage {...props} />;
  else if (section === "releases") content = <ReleasesPage {...props} />;
  else if (section.startsWith("releases/")) content = <ReleaseDetailsPage id={section.slice("releases/".length)} {...props} />;
  else if (section === "channels") content = <ChannelsPage {...props} />;
  else if (section === "config") content = <ConfigPage {...props} />;
  else if (section === "domains") content = <DomainsPage {...props} />;
  else if (section === "usage") content = <UsagePage {...props} />;
  else if (section === "settings") content = <SettingsPage {...props} />;
  else content = <EmptyState title="This Publish screen does not exist" action={<a href="#/publish">All websites</a>} />;
  return <Shell page={page}><div key={`${page} ${state}`} className="contents">{content}</div></Shell>;
}

const group = (name: string, screens: [path: string, label: string][]) => screens.map(([path, label]) => ({ path: `/publish${path}`, label, group: name }));
const site = (path: string) => `/sites/acme${path}`;

export const publish: Particle = {
  id: "publish", name: "Publish", View,
  screens: [
    ...group("Websites", [
      ["", "All websites"],
      ["?dialog=new", "Create a website"],
      ["?state=empty", "No websites yet"],
      ["?state=loading", "Loading websites"],
      ["?state=error", "Could not be loaded"],
    ]),
    ...group("Website overview", [
      [site(""), "Live and healthy"],
      [site("?state=error"), "Some details unavailable"],
      ["/sites/gone", "Website does not exist"],
    ]),
    ...group("Deploy", [
      [site("/deploy"), "Choose a folder or ZIP"],
      [site("/deploy?state=review"), "Review the build"],
      [site("/deploy?dialog=confirm"), "Confirm Live deployment"],
      [site("/deploy?state=uploading"), "Uploading new files"],
      [site("/deploy?state=preparing"), "Preparing the release"],
      [site("/deploy?state=done"), "Deployment complete"],
      [site("/deploy?state=failed"), "Interrupted and recoverable"],
      [site("/deploy?state=loading"), "Loading deployment"],
    ]),
    ...group("Releases", [
      [site("/releases"), "Immutable release history"],
      [site("/releases?state=preparing"), "A release being prepared"],
      [site("/releases?state=empty"), "No releases yet"],
      [site("/releases/r24"), "The live release"],
      [site("/releases/r23"), "Ready to promote"],
      [site("/releases/r23?dialog=promote"), "Promote a release"],
      [site("/releases/r23?dialog=rollback"), "Roll back Live"],
      [site("/releases/r23?dialog=manifest"), "Content manifest"],
      [site("/releases/r22"), "Preparation failed"],
      [site("/releases/r25"), "Preparation in progress"],
      [site("/releases/gone"), "Release does not exist"],
    ]),
    ...group("Channels & previews", [
      [site("/channels"), "Live and expiring previews"],
      [site("/channels?dialog=new"), "Create a preview"],
      [site("/channels?dialog=delete"), "Delete a preview"],
      [site("/channels?state=empty"), "No previews yet"],
      [site("/channels?state=error"), "Could not load channels"],
    ]),
    ...group("Configuration", [
      [site("/config"), "Draft URL behavior and rules"],
      [site("/config?dialog=apply"), "Apply configuration to Live"],
      [site("/config?dialog=headers"), "Response headers"],
      [site("/config?state=invalid"), "Validation errors"],
      [site("/config?state=error"), "Save conflict"],
    ]),
    ...group("Custom domains", [
      [site("/domains"), "Active domains and one problem"],
      [site("/domains?dialog=add"), "Add a domain"],
      [site("/domains?dialog=dns"), "DNS setup"],
      [site("/domains?dialog=dns&state=failed"), "DNS route failed"],
      [site("/domains?dialog=remove"), "Remove a domain"],
      [site("/domains?state=empty"), "No custom domains"],
      [site("/domains?state=error"), "Could not load domains"],
    ]),
    ...group("Usage", [
      [site("/usage"), "Requests, bandwidth, and storage"],
      [site("/usage?state=empty"), "No traffic"],
      [site("/usage?state=loading"), "Loading usage"],
      [site("/usage?state=error"), "Could not load usage"],
    ]),
    ...group("Settings", [
      [site("/settings"), "Active website settings"],
      [site("/settings?state=disabled"), "Paused website"],
      [site("/settings?dialog=move"), "Move to another space"],
      [site("/settings?dialog=pause"), "Pause website"],
      [site("/settings?dialog=delete"), "Delete website"],
      [site("/settings?state=error"), "Could not save settings"],
    ]),
  ],
};
