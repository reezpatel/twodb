import type { Meta, StoryObj } from "@storybook/react-vite";
import { NotebookPen, Bookmark, HardDrive, Mic, Code2 } from "lucide-react";
import { Button } from "../design-elements/atoms/button/button";
import { Section, Container } from "./section";
import { Eyebrow, Display, Lede, SectionHeading } from "./typography";
import { Placeholder } from "./placeholder";
import { Hairline, type HairlineFigure } from "./hairline";
import { AppTile } from "./app-tile";
import { FeatureList, FeatureItem } from "./feature-list";
import { PricingTier } from "./pricing-tier";
import { CodeFigure } from "./code-figure";
import { CompareTable } from "./compare-table";
import { SiteNav, Wordmark } from "./site-nav";
import { SiteFooter } from "./site-footer";
import { PullQuote, Legend, Cue } from "./callout";
import { Prose } from "./prose";

const meta = { title: "Blocks/Marketing", parameters: { layout: "fullscreen" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Sections: Story = {
  render: () => (
    <div>
      {(["paper", "light", "stone", "deep", "ink"] as const).map((tone) => (
        <Section key={tone} tone={tone} padding="sm">
          <Container>
            <Eyebrow tone={tone === "ink" ? "inverse" : "muted"}>tone = {tone}</Eyebrow>
            <Display size="sub" tone={tone === "ink" ? "inverse" : "ink"}>
              Sections alternate neutral shades, no borders.
            </Display>
          </Container>
        </Section>
      ))}
      <Section grid padding="md">
        <Container>
          <Eyebrow>grid</Eyebrow>
          <Display size="sub">Drafting-paper grid band, fading out.</Display>
        </Container>
      </Section>
    </div>
  ),
};

export const Typography: Story = {
  render: () => (
    <Section>
      <Container className="flex flex-col gap-10">
        <Cue items={["Self-hosted", "Second brain", "Free to run"]} />
        <Display as="h1" size="hero">
          Your second brain, on your own machine.
        </Display>
        <Display size="section">Eighteen apps. One interface.</Display>
        <Display size="sub">A second brain should be something you own.</Display>
        <Display size="card">Card title</Display>
        <Lede size="lg">Notes, files, tasks, calendar, chat, mail, bookmarks, meetings, money — and an AI that can actually read all of it.</Lede>
        <Lede>Default lede size.</Lede>
        <Eyebrow zone="ion">Capture</Eyebrow>
        <SectionHeading eyebrow="The platform" title="Built for people who will be asked to defend it." lede="Every app is a process, not a promise." />
        <SectionHeading align="center" eyebrow="Centered" title="Own your brain." lede="Free to self-host. No account. No sales call." />
        <PullQuote>One container. One login. One database. And the apps are plugins — so replacing one never means migrating everything.</PullQuote>
        <PullQuote size="lg" rule="none" align="center">
          The software is free and always will be. What you can buy is our time.
        </PullQuote>
      </Container>
    </Section>
  ),
};

const FIGS: HairlineFigure[] = ["rooms", "stack", "loop", "container", "agent", "ports", "shield", "grid", "brain", "layers"];

export const Hairlines: Story = {
  render: () => (
    <Section tone="light">
      <Container className="grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-3">
        {FIGS.map((f) => (
          <div key={f} className="flex flex-col gap-2">
            <Hairline figure={f} className="rounded-[10px] bg-paper p-6" />
            <Eyebrow>{f}</Eyebrow>
          </div>
        ))}
      </Container>
    </Section>
  ),
};

export const Placeholders: Story = {
  render: () => (
    <Section>
      <Container className="grid grid-cols-1 gap-6 sm:grid-cols-2">
        <Placeholder label="Console screenshot" />
        <Placeholder ratio="square" label="Keypad note" border="hair" />
        <Placeholder ratio="wide" hatch={false} label="No hatch" />
        <Placeholder ratio="portrait" label="Mobile" />
      </Container>
    </Section>
  ),
};

export const AppTiles: Story = {
  render: () => (
    <Section tone="light">
      <Container className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <AppTile
          href="#"
          zone="ion"
          group="Capture"
          icon={<NotebookPen />}
          name="Keypad"
          summary="Notes with backlinks, plus databases that are real Postgres tables."
          replaces="Replaces a notes app and a database you outgrew."
        />
        <AppTile
          href="#"
          zone="ion"
          group="Capture"
          icon={<Bookmark />}
          name="Inkeep"
          summary="Pin boards and a bookmark manager that syncs with Chrome."
          replaces="Replaces the bookmarks folder you never open."
          surface="paper"
        />
        <AppTile
          href="#"
          zone="tritium"
          group="Meet"
          icon={<Mic />}
          name="Meetings"
          summary="Calls with live transcription and action items that become tasks."
        />
        <AppTile
          href="#"
          zone="materials"
          group="Capture"
          icon={<HardDrive />}
          name="TwoDrive"
          summary="A file explorer over your own storage."
          size="sm"
          interactive={false}
        />
      </Container>
    </Section>
  ),
};

export const Features: Story = {
  render: () => (
    <Section>
      <Container className="flex flex-col gap-16">
        <FeatureList layout="grid2">
          <FeatureItem title="Each app is isolated.">Its own process, its own database role, its own sandbox.</FeatureItem>
          <FeatureItem title="Each release is signed.">Every file is hashed and the release can be cryptographically signed.</FeatureItem>
          <FeatureItem marker="dot" zone="ion" title="With a dot marker.">
            Zone colour lives only in the marker.
          </FeatureItem>
          <FeatureItem marker="dot" zone="tritium" title="Another dot.">
            Still muted body text.
          </FeatureItem>
        </FeatureList>
        <FeatureList layout="steps">
          <FeatureItem marker="number" index={1} zone="ion" title="You take a call.">
            Meetings listens as you talk.
          </FeatureItem>
          <FeatureItem marker="number" index={2} zone="tritium" title="Action items become tasks.">
            They land in TwoDoo.
          </FeatureItem>
          <FeatureItem marker="number" index={3} zone="transmute" title="Friday, you get reminded.">
            One-sentence automation.
          </FeatureItem>
          <FeatureItem marker="number" index={4} zone="materials" title="The report writes itself.">
            The AI reads everything.
          </FeatureItem>
        </FeatureList>
        <FeatureList layout="grid3">
          <FeatureItem surface="stone" marker="icon" icon={<Mic />} title="Card surface">
            On stone.
          </FeatureItem>
          <FeatureItem surface="stone" marker="icon" icon={<HardDrive />} title="Card surface">
            On stone.
          </FeatureItem>
          <FeatureItem surface="stone" marker="icon" icon={<Bookmark />} title="Card surface">
            On stone.
          </FeatureItem>
        </FeatureList>
      </Container>
    </Section>
  ),
};

export const Pricing: Story = {
  render: () => (
    <Section tone="stone">
      <Container className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <PricingTier
          name="Self-hosted"
          price="Free"
          description="Run it on your own machine."
          bullets={["Every app, every feature", "No seat limit", "No expiry"]}
          action={<Button width="full">Deploy with Docker</Button>}
        />
        <PricingTier
          emphasis="featured"
          name="Support"
          price="Paid"
          description="For teams running it in production."
          bullets={["Response-time commitment", "A direct line to us"]}
          action={
            <Button variant="light" width="full">
              Talk to us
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
            <Button variant="secondary" width="full">
              Talk to us
            </Button>
          }
        />
      </Container>
    </Section>
  ),
};

export const Code: Story = {
  render: () => (
    <Section>
      <Container className="grid grid-cols-1 gap-6 sm:grid-cols-2">
        <CodeFigure
          filename="docker-compose.yaml"
          code={"services:\n  postgres       # your data\n  rustfs         # your files, S3-compatible\n  twodb-control  # the console and every app"}
        />
        <CodeFigure tone="stone" filename="shell" code={"docker compose up -d"} />
      </Container>
    </Section>
  ),
};

export const Compare: Story = {
  render: () => (
    <Section tone="light">
      <Container width="narrow">
        <CompareTable
          leftHeading="You already use"
          rightHeading="How twodb meets it"
          rows={[
            { left: "Google Drive, S3, R2, MinIO", right: "TwoDrive mounts any S3-compatible backend or local path as a drive." },
            { left: "n8n, Zapier, any webhook", right: "Kinetic has webhook triggers with secrets and idempotency keys." },
            { left: "Your own email", right: "TwoMail is IMAP and SMTP — point it at your current provider." },
          ]}
        />
      </Container>
    </Section>
  ),
};

export const Legends: Story = {
  render: () => (
    <Section>
      <Container className="flex flex-col gap-8">
        <Legend
          columns={4}
          items={[
            { zone: "ion", label: "Capture" },
            { zone: "tritium", label: "Meet" },
            { zone: "transmute", label: "Act" },
            { zone: "materials", label: "Build" },
          ]}
        />
        <Legend
          columns={2}
          size="sm"
          items={[
            { zone: "glow", label: "Reaction" },
            { zone: "stone", label: "Structure" },
          ]}
        />
        <Cue frame="pill" items={["Eighteen apps", "One login", "Free to self-host"]} />
        <Wordmark href="#" size="lg" />
      </Container>
    </Section>
  ),
};

export const NavAndFooter: Story = {
  render: () => (
    <div className="flex min-h-screen flex-col">
      <SiteNav
        links={[
          { label: "Features", href: "#", active: true },
          { label: "Pricing", href: "#" },
          { label: "Docs", href: "#" },
        ]}
        secondary={
          <Button variant="ghost" size="sm">
            <Code2 /> GitHub
          </Button>
        }
        action={<Button size="sm">Deploy with Docker</Button>}
      />
      <Section grid padding="lg" className="flex-1">
        <Container>
          <Display as="h1" size="hero">
            Resize to see the mobile menu.
          </Display>
        </Container>
      </Section>
      <SiteFooter
        tagline="Your second brain, on your own machine."
        columns={[
          {
            heading: "Product",
            links: [
              { label: "Features", href: "#" },
              { label: "Pricing", href: "#" },
            ],
          },
          {
            heading: "Developers",
            links: [
              { label: "Docs", href: "#" },
              { label: "GitHub", href: "#" },
            ],
          },
          { heading: "Company", links: [{ label: "Support", href: "#" }] },
        ]}
        note="Free to self-host. No account. No sales call."
      />
    </div>
  ),
};

export const LongForm: Story = {
  render: () => (
    <Section>
      <Container width="narrow">
        <Prose>
          <h2>Prose — long-form document typography</h2>
          <p>
            Legal pages, changelogs and guides use <code>Prose</code> so their headings, lists and links are styled once, in blocks.
          </p>
          <ul>
            <li>Descendant selectors style plain JSX or rendered Markdown.</li>
            <li>
              Body copy is <strong>ink-muted</strong>; emphasis returns to ink.
            </li>
          </ul>
          <h3>Sub-heading</h3>
          <p>
            Links look like <a href="#">this one</a>, and inline <code>code</code> sits on a stone chip.
          </p>
          <hr />
          <p>See also another document.</p>
        </Prose>
      </Container>
    </Section>
  ),
};
