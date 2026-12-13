import { Link } from "react-router";
import { AppTile, Container, Cue, Display, Eyebrow, Lede, Section } from "@twodb/blocks";
import { APPS, GROUPS, GROUP_ZONE } from "../data/apps";
import { usePageMeta } from "../components/use-page-meta";

export function FeaturesPage() {
  usePageMeta(
    "Features — eighteen apps, one login | twodb",
    "Each of these is a real app running inside the same console, with the same login and the same backup. Take the ones you need.",
  );
  return (
    <>
      <Section grid padding="md">
        <Container className="flex max-w-3xl flex-col gap-6">
          <Cue items={["Eighteen apps", "One login", "Free to self-host"]} />
          <Display as="h1" size="hero">
            Everything, in one place.
          </Display>
          <Lede size="lg">Each of these is a real app running inside the same console, with the same login and the same backup. Take the ones you need.</Lede>
        </Container>
      </Section>
      {GROUPS.map((group, i) => {
        const apps = APPS.filter((a) => a.group === group);
        return (
          <Section key={group} tone={i % 2 === 0 ? "light" : "paper"} padding="sm">
            <Container className="grid grid-cols-1 gap-6 lg:grid-cols-[180px_1fr]">
              <Eyebrow zone={GROUP_ZONE[group]} tone="ink" className="lg:pt-5">
                {group}
              </Eyebrow>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {apps.map((app) => (
                  <AppTile
                    key={app.slug}
                    as={Link}
                    to={`/features/${app.slug}`}
                    zone={GROUP_ZONE[app.group]}
                    icon={<app.icon />}
                    name={app.name}
                    summary={app.tagline}
                    replaces={app.replaces}
                    surface={i % 2 === 0 ? "paper" : "stone"}
                  />
                ))}
              </div>
            </Container>
          </Section>
        );
      })}
    </>
  );
}
