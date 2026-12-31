import { Badge, Button, EmptyState, Grid, ItemCard, Page, PageHeader, Tile } from "@twodb/blocks";
import { Building2, Plug } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { call } from "../api/client.ts";
import { useHere, useRead } from "../parts/data.ts";
import { TextDialog } from "../parts/dialogs.tsx";
import { Loaded } from "../parts/Loaded.tsx";
import { appsOf, isSite, placeIn, type Place } from "../parts/places.tsx";

/** The hub's one page: a card for every app that is on in the open workspace. The rest is in the menu of the user icon. */
export function HomePage() {
  const { me } = useHere();
  const plugins = useRead("kernel.plugins", {}, me.workspace);
  return (
    <Page>
      <PageHeader title={me.workspace_name} description="Everything in this workspace." badges={me.is_owner ? <Badge size="sm">Owner</Badge> : undefined} />
      <Loaded of={plugins}>
        {(all) => {
          const apps = appsOf(all);
          return apps.length ? (
            <Grid columns="cards" gap="md">
              {apps.map((a) => (
                <AppCard key={a.id} label={a.label} about={a.about} icon={a.icon} pages={a.pages} />
              ))}
            </Grid>
          ) : (
            <EmptyState filled icon={<Plug />} title="No apps yet" description="Apps are part of the server. Update it to get them." />
          );
        }}
      </Loaded>
    </Page>
  );
}

/** Somebody without a workspace: the first one is made here. */
export function NoWorkspace() {
  const [open, setOpen] = useState(false);
  return (
    <Page>
      <PageHeader title="TwoDB" description="Your workspaces, and the apps in them." />
      <EmptyState
        filled
        icon={<Building2 />}
        title="No workspace yet"
        description="A workspace holds the apps and the people who work with them. Make one to begin."
        action={
          <Button onClick={() => setOpen(true)}>
            <Building2 /> New workspace
          </Button>
        }
      />
      {open ? <TextDialog title="New workspace" label="Name" submit="Create" onClose={() => setOpen(false)} run={(name) => call("kernel.account.create_workspace", { name })} done="The workspace was created." /> : null}
    </Page>
  );
}

/** One app. It opens its first page; if it has several, the others are named below. */
function AppCard({ label, about, icon, pages }: { label: string; about: string; icon: ReactNode; pages: Place[] }) {
  const { me } = useHere();
  const navigate = useNavigate();
  const first = pages[0]!;
  const href = placeIn(me.workspace, first);
  // Another website of the server is loaded by the browser.
  const site = isSite(href);
  return (
    <ItemCard
      hatched
      href={href}
      onOpen={site ? undefined : () => void navigate(href)}
      media={<Tile name={label} icon={icon} size="sm" />}
      title={label}
      description={about}
      footer={<span role="presentation">{pages.length > 1 ? pages.map((p) => p.label).join(" · ") : first.site ? "Another website" : first.label}</span>}
    />
  );
}

