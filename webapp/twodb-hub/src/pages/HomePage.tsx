import { Button, PageHeader, Row, Rows, Section } from "@twodb/blocks";
import { Link } from "react-router";
import { useHere, useRead } from "../parts/data.ts";
import { Loaded } from "../parts/Loaded.tsx";
import { appsOf, isSite, inWorkspace, placeIn, type Place } from "../parts/places.tsx";

/** The first page of a workspace: everything that is in it. */
export function HomePage() {
  const { me } = useHere();
  const plugins = useRead("kernel.plugins", {}, me.workspace);
  return (
    <>
      <PageHeader title={me.workspace_name} description="Everything in this workspace." />
      <Loaded of={plugins}>
        {(all) => appsOf(all).map((a) => (
          <Section key={a.id} title={a.label} description={a.about}>
            <Places all={a.pages} />
          </Section>
        ))}
      </Loaded>
      <Section title="Workspace">
        <Places all={inWorkspace} />
      </Section>
    </>
  );
}

function Places({ all }: { all: Place[] }) {
  const { me } = useHere();
  return (
    <Rows>
      {all.map((p) => (
        <Row
          key={p.site ?? p.path}
          media={p.icon}
          title={<Link to={placeIn(me.workspace, p)} reloadDocument={isSite(placeIn(me.workspace, p))}>{p.label}</Link>}
          description={p.about}
          actions={
            <Button size="sm" variant="secondary" asChild>
              <Link to={placeIn(me.workspace, p)} reloadDocument={isSite(placeIn(me.workspace, p))} aria-label={`Open ${p.label}`}>
                Open
              </Link>
            </Button>
          }
        />
      ))}
    </Rows>
  );
}
