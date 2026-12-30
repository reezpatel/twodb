import { Badge, EmptyState, Grid, ItemCard, PageHeader, Tile } from "@twodb/blocks";
import { Plug } from "lucide-react";
import type { ReactNode } from "react";
import { useNavigate } from "react-router";
import { useHere, useRead } from "../parts/data.ts";
import { Loaded } from "../parts/Loaded.tsx";
import { appsOf, isSite, placeIn, type Place } from "../parts/places.tsx";

/** The first page of a workspace: a card for every app that is on. The rest of the workspace is in the menu. */
export function HomePage() {
  const { me } = useHere();
  const plugins = useRead("kernel.plugins", {}, me.workspace);
  return (
    <>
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
    </>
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
      media={<Tile name={label} icon={icon} />}
      title={label}
      description={about}
      footer={
        <span role="presentation">
          {pages.length > 1 ? pages.map((p) => p.label).join(" · ") : first.site ? "Another website" : first.label}
        </span>
      }
    />
  );
}

