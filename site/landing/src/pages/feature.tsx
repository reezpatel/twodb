import { Link, useParams } from "react-router";
import { ArrowLeft, ArrowRight } from "lucide-react";
import {
  AppTile,
  Button,
  Container,
  Cue,
  Display,
  Eyebrow,
  FeatureItem,
  FeatureList,
  Hairline,
  Lede,
  Placeholder,
  PullQuote,
  Section,
  SectionHeading,
  type HairlineFigure,
} from "@twodb/blocks";
import { APPS, GROUP_ZONE, appBySlug } from "../data/apps";
import { DOCKER_URL } from "../data/links";
import { NotFoundPage } from "./not-found";
import { usePageMeta } from "../components/use-page-meta";

const FIG: Record<string, HairlineFigure> = {
  Capture: "grid",
  Meet: "loop",
  Connect: "ports",
  Recall: "agent",
  Act: "loop",
  Build: "container",
  Talk: "ports",
  Plan: "grid",
  Money: "layers",
};

export function FeaturePage() {
  const { slug = "" } = useParams();
  const app = appBySlug(slug);
  usePageMeta(
    app ? `${app.name} — ${app.tagline} | twodb` : "Not found | twodb",
    app ? `${app.tagline} ${app.replaces} Free to self-host, one of eighteen apps in twodb.` : undefined,
  );
  if (!app) return <NotFoundPage />;

  const zone = GROUP_ZONE[app.group];
  const idx = APPS.findIndex((a) => a.slug === app.slug);
  const next = APPS[(idx + 1) % APPS.length];
  const prev = APPS[(idx - 1 + APPS.length) % APPS.length];
  const related = app.connects.map((c) => APPS.find((a) => a.name === c.app)).filter((a): a is NonNullable<typeof a> => Boolean(a));
  const Icon = app.icon;

  return (
    <>
      {/* 1. Hero */}
      <Section grid padding="lg">
        <Container className="grid grid-cols-1 items-center gap-10 lg:grid-cols-[1.1fr_1fr]">
          <div className="flex flex-col gap-6">
            <Link to="/features" className="inline-flex items-center gap-1 font-sans text-sm text-ink-muted hover:text-ink">
              <ArrowLeft className="size-4" /> All apps
            </Link>
            <Eyebrow zone={zone} tone="ink">
              {app.group} · {app.name}
            </Eyebrow>
            <Display as="h1" size="hero">
              {app.headline}
            </Display>
            <Lede size="lg">{app.lede}</Lede>
            <div className="flex flex-col gap-3 sm:flex-row">
              <Button asChild size="lg">
                <a href={DOCKER_URL}>Deploy with Docker</a>
              </Button>
              <Button asChild variant="ghost" size="lg">
                <Link to="/features">
                  See all eighteen <ArrowRight />
                </Link>
              </Button>
            </div>
          </div>
          <Placeholder ratio="screen" label={`${app.name} — screenshot`}>
            <span className="absolute left-4 top-4 inline-flex size-12 items-center justify-center rounded-[8px] bg-paper text-ink [&_svg]:size-6">
              <Icon />
            </span>
          </Placeholder>
        </Container>
      </Section>

      {/* 2. What it replaces */}
      <Section tone="light" padding="sm">
        <Container className="grid grid-cols-1 gap-6 lg:grid-cols-[180px_1fr]">
          <Eyebrow className="lg:pt-1">What it replaces</Eyebrow>
          <div className="flex flex-col gap-4">
            <Lede tone="ink" size="lg">
              {app.before}
            </Lede>
            <Lede>{app.replaces}</Lede>
          </div>
        </Container>
      </Section>

      {/* 3. What it does */}
      <Section>
        <Container className="flex flex-col gap-10">
          <SectionHeading eyebrow="What it does" title={`${app.name}, in practice.`} />
          <FeatureList layout="grid2">
            {app.does.map((d, i) => (
              <FeatureItem key={i} marker="dot" zone={zone} title={d.title}>
                {d.body}
              </FeatureItem>
            ))}
          </FeatureList>
        </Container>
      </Section>

      {/* 4. How it connects */}
      <Section tone="stone">
        <Container className="grid grid-cols-1 items-start gap-10 lg:grid-cols-[1fr_1fr]">
          <div className="flex flex-col gap-8">
            <SectionHeading
              eyebrow="How it connects"
              title="Same login. Same database. No integrations."
              lede={`${app.name} is one of eighteen apps on the same runtime. These are the ones it talks to out of the box.`}
            />
            <FeatureList layout="list">
              {app.connects.map((c, i) => (
                <FeatureItem key={i} marker="dot" zone={GROUP_ZONE[APPS.find((a) => a.name === c.app)?.group ?? app.group]} title={c.app}>
                  {c.how}
                </FeatureItem>
              ))}
            </FeatureList>
          </div>
          <Hairline figure={FIG[app.group]} className="rounded-[10px] bg-paper p-8" />
        </Container>
      </Section>

      {/* 5. Why self-hosted matters here */}
      <Section tone="deep">
        <Container className="flex flex-col gap-8">
          <Eyebrow>Why self-hosted matters here</Eyebrow>
          <PullQuote size="lg">{app.sovereignty}</PullQuote>
          <Cue tone="ink" items={["Your database", "Your storage", "Your keys"]} />
        </Container>
      </Section>

      {/* 6. Limits */}
      <Section tone="light" padding="sm">
        <Container className="grid grid-cols-1 gap-6 lg:grid-cols-[180px_1fr]">
          <Eyebrow className="lg:pt-1">Limits</Eyebrow>
          <ul className="flex flex-col gap-3">
            {app.limits.map((l, i) => (
              <li key={i} className="flex gap-3 font-sans text-[15px] leading-[23px] text-ink-muted">
                <span aria-hidden className="mt-2.5 size-1.5 shrink-0 rounded-full bg-pin" />
                {l}
              </li>
            ))}
            <li className="font-sans text-[13px] italic text-ink-muted/80">We'd rather tell you here than have you find out after you've moved in.</li>
          </ul>
        </Container>
      </Section>

      {/* 7. Get it */}
      <Section tone="ink">
        <Container className="flex flex-col items-start gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-col gap-3">
            <Eyebrow tone="inverse">Get it</Eyebrow>
            <Display size="sub" tone="inverse">
              {app.name} is included. So are the other seventeen.
            </Display>
            <Lede tone="inverse">Free to self-host. No account. No sales call.</Lede>
          </div>
          <Button asChild size="lg" variant="light">
            <a href={DOCKER_URL}>Deploy with Docker</a>
          </Button>
        </Container>
      </Section>

      {/* 8. Next */}
      <Section padding="sm">
        <Container className="flex flex-col gap-8">
          {related.length ? (
            <>
              <Eyebrow>Works with</Eyebrow>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {related.map((r) => (
                  <AppTile
                    key={r.slug}
                    as={Link}
                    to={`/features/${r.slug}`}
                    zone={GROUP_ZONE[r.group]}
                    group={r.group}
                    icon={<r.icon />}
                    name={r.name}
                    summary={r.summary}
                    surface="stone"
                    size="sm"
                  />
                ))}
              </div>
            </>
          ) : null}
          <div className="flex items-center justify-between gap-4 border-t border-outline pt-6">
            <Button asChild variant="ghost">
              <Link to={`/features/${prev.slug}`}>
                <ArrowLeft /> {prev.name}
              </Link>
            </Button>
            <Button asChild variant="ghost">
              <Link to={`/features/${next.slug}`}>
                {next.name} <ArrowRight />
              </Link>
            </Button>
          </div>
        </Container>
      </Section>
    </>
  );
}
