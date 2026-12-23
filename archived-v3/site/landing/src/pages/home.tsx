import { Link } from "react-router";
import { ArrowRight } from "lucide-react";
import {
  Button,
  Section,
  Container,
  SectionHeading,
  Display,
  Lede,
  Eyebrow,
  Cue,
  PullQuote,
  Placeholder,
  Hairline,
  AppTile,
  FeatureList,
  FeatureItem,
  PricingTier,
  CodeFigure,
  CompareTable,
  Legend,
} from "@twodb/blocks";
import { APPS, GROUP_ZONE } from "../data/apps";
import { CONTACT_URL, DEMO_PLUGIN_URL, DOCKER_URL, DOCS_URL, GITHUB_URL } from "../data/links";
import { usePageMeta } from "../components/use-page-meta";

export function HomePage() {
  usePageMeta(
    "twodb — your second brain, on your own machine",
    "Notes, files, tasks, calendar, chat, mail, bookmarks, meetings, money — and an AI that can read all of it. Eighteen apps, one login, one container. Free to self-host.",
  );

  return (
    <>
      {/* 1. Hero */}
      <Section grid padding="lg">
        <Container className="flex flex-col gap-10 lg:gap-14">
          <div className="flex max-w-3xl flex-col gap-6">
            <Cue items={["Self-hosted", "Second brain", "Free to run"]} />
            <Display as="h1" size="hero">
              Your second brain, on your own machine.
            </Display>
            <Lede size="lg">
              Notes, files, tasks, calendar, chat, mail, bookmarks, meetings, money — and an AI that can actually read all of it. One login. One container. Free
              to run.
            </Lede>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <Button asChild size="lg">
                <a href={DOCKER_URL}>Deploy with Docker</a>
              </Button>
              <Button asChild variant="ghost" size="lg">
                <Link to="/features">
                  See what's inside <ArrowRight />
                </Link>
              </Button>
            </div>
          </div>
          <Placeholder ratio="screen" label="Console — Keypad note open, Tactick board behind" className="w-full" />
        </Container>
      </Section>

      {/* 2. The problem */}
      <Section tone="light">
        <Container className="grid grid-cols-1 items-center gap-12 lg:grid-cols-[1.1fr_1fr]">
          <div className="flex flex-col gap-6">
            <SectionHeading eyebrow="The problem" title="Eight rented rooms, and the connections live in your head." />
            <Lede>
              Your notes are in one app. Your files in another. Your bookmarks in the browser, your tasks in a third, the invoice you need in your inbox, the
              meeting where you decided it in a recording you'll never open again — and the thread that ties them together in your memory.
            </Lede>
            <Lede>Every one of those tools promises export. Not one of them promises import.</Lede>
            <PullQuote>That's not an oversight. That's the business model.</PullQuote>
          </div>
          <Hairline figure="rooms" stroke="muted" className="mx-auto max-w-md lg:max-w-none" />
        </Container>
      </Section>

      {/* 3. The turn */}
      <Section>
        <Container className="grid grid-cols-1 items-center gap-12 lg:grid-cols-[1fr_1.1fr]">
          <Hairline figure="stack" className="order-last mx-auto max-w-md lg:order-first lg:max-w-none" />
          <div className="flex flex-col gap-6">
            <SectionHeading eyebrow="The turn" title="A second brain should be something you own." />
            <Lede>
              Self-hosting used to mean choosing worse software — five half-finished tools, five logins, five backup scripts, and a wiki you were afraid to
              touch.
            </Lede>
            <Lede tone="ink">It doesn't have to.</Lede>
            <Lede>
              twodb is a platform before it's an app. Identity, storage, secrets, isolation and installs are the product. Every tool on top is a plugin: its own
              database, its own process, its own signed release.
            </Lede>
            <PullQuote>One container. One login. One database. And the apps are plugins — so replacing one never means migrating everything.</PullQuote>
          </div>
        </Container>
      </Section>

      {/* 4. The loop */}
      <Section tone="stone">
        <Container className="flex flex-col gap-12">
          <SectionHeading
            eyebrow="The loop"
            title="A meeting becomes minutes. Minutes become tasks. Tasks become a report."
            lede="This is what a second brain actually means, and it's the part no single app can do."
          />
          <FeatureList layout="steps">
            <FeatureItem marker="number" index={1} zone="ion" title="You take a call.">
              Meetings listens as you talk — live transcript, speakers, timestamps. When it ends you get a summary: the overview, the decisions, the action
              items.
            </FeatureItem>
            <FeatureItem marker="number" index={2} zone="tritium" title="The action items become tasks.">
              They land in TwoDoo, assigned and dated, so they don't die in a transcript.
            </FeatureItem>
            <FeatureItem marker="number" index={3} zone="transmute" title="Friday, you get reminded.">
              An automation you described in one sentence — <em>"every Friday, tell me what's still open"</em> — checks the list and tells you.
            </FeatureItem>
            <FeatureItem marker="number" index={4} zone="materials" title="The report writes itself.">
              Ask for the client update. The AI reads the transcript, the tasks, your notes and last month's thread — because they're all on the same runtime —
              and drafts it.
            </FeatureItem>
          </FeatureList>
          <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-[1fr_auto]">
            <Cue tone="ink" items={["Four apps", "Zero integrations", "No export, no import, no \u201cconnect your account\u201d"]} />
            <Hairline figure="loop" className="w-48 justify-self-center lg:justify-self-end" />
          </div>
        </Container>
      </Section>

      {/* 5. What's inside */}
      <Section id="apps">
        <Container className="flex flex-col gap-10">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
            <SectionHeading eyebrow="What's inside" title="Eighteen apps. One interface." />
            <Button asChild variant="secondary">
              <Link to="/features">
                Browse all eighteen <ArrowRight />
              </Link>
            </Button>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {APPS.map((app) => (
              <AppTile
                key={app.slug}
                as={Link}
                to={`/features/${app.slug}`}
                zone={GROUP_ZONE[app.group]}
                group={app.group}
                icon={<app.icon />}
                name={app.name}
                summary={app.summary}
                surface="stone"
              />
            ))}
          </div>
          <Legend
            columns={4}
            size="sm"
            items={[
              { zone: "ion", label: "Capture & connect" },
              { zone: "tritium", label: "Meet & recall" },
              { zone: "transmute", label: "Act & plan" },
              { zone: "materials", label: "Build, talk & money" },
            ]}
          />
        </Container>
      </Section>

      {/* 6. The AI */}
      <Section tone="light">
        <Container className="grid grid-cols-1 items-center gap-12 lg:grid-cols-[1fr_1fr]">
          <div className="flex flex-col gap-6">
            <SectionHeading eyebrow="The AI" title="An AI that already knows where everything is." />
            <Lede>Most assistants are a chat box next to your data. They can't reach it, so they guess — or you spend a weekend writing integrations.</Lede>
            <Lede>
              Here, your notes, files, tasks, boards and workflows aren't behind someone else's API. They're plugins on the same runtime. Every one of them
              publishes its capability list the moment it's installed — which means the agent can use an app you installed five minutes ago without anyone
              writing a line of glue code.
            </Lede>
            <Lede>
              It can search your notes and answer from them. It can open a ticket, move a card, edit a diagram, kick off a workflow, and tell you what it did.
            </Lede>
            <FeatureList layout="list">
              <FeatureItem marker="dot" zone="glow" title="And it can only do what you allow.">
                Tool access is an allow-list, set per agent and per Space. Model access runs through your own gateway, so you choose the provider, see the
                usage, and hold the key.
              </FeatureItem>
            </FeatureList>
          </div>
          <div className="flex flex-col gap-4">
            <Hairline figure="agent" className="rounded-[10px] bg-paper p-8" />
            <Placeholder ratio="video" label="Decode — agent moving a Tactick card" />
          </div>
        </Container>
      </Section>

      {/* 7. Interop */}
      <Section>
        <Container className="flex flex-col gap-10">
          <SectionHeading
            eyebrow="Interop"
            title="Keep the tools you already like."
            lede="twodb replaces what you'd rather own. It doesn't wall you off from what you'd rather keep."
          />
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-[2fr_1fr]">
            <CompareTable
              leftHeading="You already use"
              rightHeading="How twodb meets it"
              rows={[
                { left: "Google Drive, S3, R2, MinIO", right: "TwoDrive mounts any S3-compatible backend or local path as a drive." },
                { left: "n8n, Zapier, any webhook", right: "Kinetic has webhook triggers with secrets and idempotency keys; script nodes call any endpoint." },
                { left: "Your own email", right: "TwoMail is IMAP and SMTP — point it at your current provider." },
                { left: "MCP servers", right: "Toolkit hosts external MCP servers and hands their tools to your agents." },
                { left: "OpenAI-compatible clients", right: "Two Router serves a compatible API. Point your client at it with a scoped key." },
                { left: "Any SaaS with an API", right: "Toolkit connectors, or the app's API with a workspace key." },
                { left: "Your own machines", right: "Dispatch runners. NixOS, Homebrew and Chocolatey packages included." },
              ]}
            />
            <div className="flex flex-col gap-6 lg:pt-10">
              <Hairline figure="ports" stroke="muted" />
              <Cue tone="ink" items={["In-house by default", "Interoperable on demand"]} />
            </div>
          </div>
        </Container>
      </Section>

      {/* 8. The platform */}
      <Section id="platform" tone="deep">
        <Container className="flex flex-col gap-12">
          <div className="grid grid-cols-1 items-end gap-8 lg:grid-cols-[1fr_auto]">
            <SectionHeading eyebrow="The platform" title="Built for people who will be asked to defend it." lede="Every app is a process, not a promise." />
            <Hairline figure="shield" className="w-40 justify-self-start lg:justify-self-end" />
          </div>
          <FeatureList layout="grid3">
            <FeatureItem surface="card" title="Each app declares what it needs.">
              Its methods, its permissions, its database version, its rollback floor. The console builds the interface, the API, the docs and the agent tools
              from that one declaration.
            </FeatureItem>
            <FeatureItem surface="card" title="Each app is isolated.">
              Its own process, its own database role, its own sandbox. Third-party apps run with no access to your network, read-only code, and capped CPU and
              memory.
            </FeatureItem>
            <FeatureItem surface="card" title="Each release is signed.">
              Every file is hashed and the release can be cryptographically signed. The console verifies it before running anything.
            </FeatureItem>
            <FeatureItem surface="card" title="Rollback that respects your data.">
              Upgrade, keep the old version runnable, and roll back to it — with a compatibility floor so you can't roll back into a database that has moved on.
            </FeatureItem>
            <FeatureItem surface="card" title="No shared secrets.">
              An app never sees your session, your storage keys or the auth secret. It gets its own database and nothing more.
            </FeatureItem>
            <FeatureItem surface="card" title="Checked, not trusted.">
              Storage, notifications, preferences, spaces — every request is checked against what the app declared. Admin surfaces are always denied.
            </FeatureItem>
          </FeatureList>
          <Lede size="sm" measure="none" className="italic">
            We don't claim certifications we don't have. We publish the architecture so you can audit it instead of trusting a badge.
          </Lede>
        </Container>
      </Section>

      {/* 9. Design */}
      <Section id="design">
        <Container className="grid grid-cols-1 items-center gap-12 lg:grid-cols-[1fr_1fr]">
          <div className="flex flex-col gap-6">
            <SectionHeading eyebrow="Design" title="Built like a technical drawing, not a dashboard." />
            <Lede>
              The interface starts on warm drafting paper with a faint grid. Every edge is the same line. Colour is never decoration — the four pastel zones
              tell you <em>which part of the system</em> you're looking at, and they always come with a legend. No glow, no gradients, no drop shadows. One idea
              per surface.
            </Lede>
            <Lede>
              It isn't a theme applied at the end. It's the system all eighteen apps are built from. That's why a finance tracker, a diagram board and a chat
              app look like they belong to the same product. Because they do.
            </Lede>
            <Legend
              columns={2}
              items={[
                { zone: "ion", label: "Ion — zone 1" },
                { zone: "tritium", label: "Tritium — zone 2" },
                { zone: "transmute", label: "Transmute — zone 3" },
                { zone: "materials", label: "Materials — zone 4" },
              ]}
            />
          </div>
          <div className="il-sheet rounded-[10px]">
            <Hairline figure="layers" />
          </div>
        </Container>
      </Section>

      {/* 10. Deploy */}
      <Section id="deploy" tone="stone">
        <Container className="grid grid-cols-1 items-center gap-12 lg:grid-cols-[1fr_1fr]">
          <div className="flex flex-col gap-6">
            <SectionHeading eyebrow="Deploy" title="One command. Your hardware." />
            <Lede>That's the whole stack. First boot creates its own database, roles and bucket. Open the console, register a passkey, and you're in.</Lede>
            <Lede>
              Also packaged as a <strong className="text-ink">NixOS module</strong>, a <strong className="text-ink">Homebrew formula</strong> and a{" "}
              <strong className="text-ink">Chocolatey package</strong> for the runner.
            </Lede>
            <div className="flex flex-col gap-3 sm:flex-row">
              <Button asChild size="lg">
                <a href={DOCS_URL} target="_blank" rel="noreferrer">
                  Read the deploy guide
                </a>
              </Button>
              <Button asChild variant="ghost" size="lg">
                <a href={GITHUB_URL} target="_blank" rel="noreferrer">
                  View on GitHub <ArrowRight />
                </a>
              </Button>
            </div>
          </div>
          <div className="flex flex-col gap-4">
            <CodeFigure
              filename="docker-compose.yaml"
              code={"services:\n  postgres       # your data\n  rustfs         # your files, S3-compatible\n  twodb-control  # the console and every app"}
            />
            <CodeFigure tone="paper" filename="shell" code="docker compose up -d" />
          </div>
        </Container>
      </Section>

      {/* 11. Pricing */}
      <Section id="pricing" tone="light">
        <Container className="flex flex-col gap-12">
          <SectionHeading align="center" eyebrow="Pricing" title="Free to self-host. Paid when you want us on the hook." />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <PricingTier
              name="Self-hosted"
              price="Free"
              description="Run it on your own machine."
              bullets={["Every app, every feature", "No seat limit", "No expiry"]}
              action={
                <Button asChild width="full">
                  <a href={DOCKER_URL}>Deploy with Docker</a>
                </Button>
              }
            />
            <PricingTier
              emphasis="featured"
              name="Support"
              price="Paid"
              description="For teams running it in production."
              bullets={["A response-time commitment", "A direct line to us"]}
              action={
                <Button asChild variant="light" width="full">
                  <a href={CONTACT_URL}>Talk to us about support</a>
                </Button>
              }
            />
            <PricingTier
              emphasis="quiet"
              name="Hosted"
              price="Paid"
              description="We run it for you."
              bullets={["No servers", "No backups", "No upgrades to think about"]}
              action={
                <Button asChild variant="secondary" width="full">
                  <a href={CONTACT_URL}>Talk to us about hosting</a>
                </Button>
              }
            />
          </div>
          <PullQuote rule="none" align="center" size="lg" className="mx-auto max-w-2xl">
            The software is free and always will be. What you can buy is our time.
          </PullQuote>
        </Container>
      </Section>

      {/* 12. Docs */}
      <Section>
        <Container className="grid grid-cols-1 items-center gap-12 lg:grid-cols-[1.1fr_1fr]">
          <div className="flex flex-col gap-6">
            <SectionHeading eyebrow="Docs" title="The plugin guide is public." />
            <Lede>
              An app here is a declaration and an entry point. Say what your app can do, and the console gives it a database, file storage, encrypted secrets, a
              place in the interface, an API and agent tools — without you building any of that.
            </Lede>
            <Lede>Thirteen chapters, from the trust model to packaging, including the one that lists what isn't hardened yet.</Lede>
            <Cue
              items={[
                "Architecture",
                "Manifest",
                "Handlers and data",
                "Host services",
                "Microfrontend",
                "Testing",
                "Packaging",
                "Migration",
                "Production hardening",
              ]}
            />
            <div className="flex flex-col gap-3 sm:flex-row">
              <Button asChild size="lg" variant="secondary">
                <a href={DOCS_URL} target="_blank" rel="noreferrer">
                  Read the guide
                </a>
              </Button>
              <Button asChild variant="ghost" size="lg">
                <a href={DEMO_PLUGIN_URL} target="_blank" rel="noreferrer">
                  Browse the demo app <ArrowRight />
                </a>
              </Button>
            </div>
          </div>
          <Hairline figure="container" className="mx-auto max-w-md lg:max-w-none" />
        </Container>
      </Section>

      {/* 13. Footer CTA */}
      <Section tone="ink" padding="lg">
        <Container className="flex flex-col items-center gap-8 text-center">
          <Eyebrow tone="inverse" align="center">
            Self-hosted · Second brain · Free to run
          </Eyebrow>
          <Display as="p" size="hero" tone="inverse" align="center">
            Own your brain.
          </Display>
          <Button asChild size="lg" variant="light">
            <a href={DOCKER_URL}>Deploy with Docker</a>
          </Button>
          <Lede tone="inverse" align="center">
            Free to self-host. No account. No sales call.
          </Lede>
        </Container>
      </Section>
    </>
  );
}
