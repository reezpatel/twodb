import { Link } from "react-router";
import { Container, Cue, Display, Lede, Prose, Section } from "@twodb/blocks";
import { CONTACT_URL, DOCS_URL, GITHUB_URL } from "../data/links";
import { usePageMeta } from "../components/use-page-meta";

const UPDATED = "13 December 2026";

export function TermsPage() {
  usePageMeta(
    "Terms of service — twodb",
    "The terms for using this website and the twodb software: what you get, what we don't promise, and where the line sits between self-hosted and hosted.",
  );

  return (
    <>
      <Section grid padding="md">
        <Container width="narrow" className="flex flex-col gap-6">
          <Cue items={["Terms", `Updated ${UPDATED}`]} />
          <Display as="h1" size="hero">
            Terms, in plain language.
          </Display>
          <Lede size="lg">
            You're reading a website and, probably, about to run some software. Here's what we're promising, what we're not, and what we expect from you.
          </Lede>
        </Container>
      </Section>

      <Section padding="md">
        <Container width="narrow">
          <Prose>
            <h2>The short version</h2>
            <ul>
              <li>
                Self-hosted twodb is <strong>free to run</strong>. Run it on your own hardware, for as long as you like.
              </li>
              <li>
                The software is provided <strong>as is</strong>. It's yours to audit — the source is public — but not ours to warrant.
              </li>
              <li>
                You are <strong>responsible for your own data</strong>: your backups, your keys, your access control.
              </li>
              <li>Paid support and paid hosting are separate services with their own written agreement.</li>
              <li>Don't attack the site, don't resell our name, don't blame us for what you configured.</li>
            </ul>

            <h2>1. Who these terms are between</h2>
            <p>
              These terms cover your use of this website and of the twodb software when you obtain it from us or from our public repository. When you self-host,
              no account is created, no contract of service is formed for the running of your instance, and we have no operational role in it.
            </p>

            <h2>2. The software</h2>
            <h3>2.1 Licence</h3>
            <p>
              The twodb source is published at{" "}
              <a href={GITHUB_URL} target="_blank" rel="noreferrer">
                github.com/reezpatel/twodb
              </a>
              . The licence stated in that repository governs your right to use, copy, modify and distribute the code. If the repository states no licence, then
              no rights are granted beyond what the law allows you anyway, and you should ask us before relying on anything else.
            </p>
            <h3>2.2 Free of charge</h3>
            <p>
              Self-hosted use is free. There is no seat count, no expiry, no feature held back behind a paid tier, no licence key, and no technical measure that
              disables the software after a period of time.
            </p>
            <h3>2.3 No warranty</h3>
            <p>
              The software is provided <strong>as is and as available</strong>, without warranties of any kind, express or implied, including merchantability,
              fitness for a particular purpose and non-infringement. We do not promise that it will be uninterrupted, error-free, or that it will preserve your
              data. Back it up.
            </p>
            <h3>2.4 Plugins and third-party components</h3>
            <p>
              twodb installs plugins from sources you specify. Plugins you install from third parties are not ours, are not reviewed by us, and are governed by
              their own terms. The platform runs them isolated and sandboxed, but isolation is a boundary, not a guarantee. Install what you trust.
            </p>

            <h2>3. Your responsibilities</h2>
            <ul>
              <li>
                <strong>Backups.</strong> You are responsible for backing up your database, your storage bucket and your encryption keys. Losing a key means
                losing the data it protects, and we cannot recover it for you.
              </li>
              <li>
                <strong>Access.</strong> You are responsible for who can reach your instance and what they can do. Expose it to the internet only with TLS and,
                ideally, a private network in front of it.
              </li>
              <li>
                <strong>Lawful use.</strong> Use it within the law where you are. Don't use it to store or distribute material you have no right to, to harass
                people, or to break into systems.
              </li>
              <li>
                <strong>Third-party services.</strong> Model providers, mail providers, storage backends and webhooks you connect are governed by your
                agreements with them, and their costs are yours.
              </li>
              <li>
                <strong>Your data.</strong> You keep all rights to it. We claim none of it. We couldn't read it if we wanted to.
              </li>
            </ul>

            <h2>4. What we don't promise</h2>
            <p>
              We don't claim certifications we don't hold, and we don't describe the software as "enterprise-grade", "compliant" or "audited" unless that's
              literally true. Instead we publish the architecture so you can evaluate it yourself. The plugin guide includes a chapter listing what is{" "}
              <em>not</em> yet hardened — read it before you trust the system with something that matters.
            </p>
            <p>
              twodb is under active development. Features change, interfaces change, and things break. Take a backup before you upgrade, and read the release
              notes.
            </p>

            <h2>5. Paid support and hosting</h2>
            <p>
              Paid support and hosted instances are separate services, provided under a written agreement that sets out scope, response times, price, data
              location, backups, export and termination. Nothing on this website is an offer capable of acceptance for those services, and no service level
              exists until that agreement is signed by both of us. Prices shown anywhere on this site are indicative only.
            </p>

            <h2>6. This website</h2>
            <p>
              The content here is provided for information. We try to keep it accurate but it may be out of date, and it doesn't constitute advice. The names,
              marks and design of twodb belong to us; the names and marks of other products belong to their owners and are used only to describe what our
              software interoperates with.
            </p>
            <p>You may link to this site freely. Please don't scrape it aggressively, attack it, or present it as your own.</p>

            <h2>7. Limits of liability</h2>
            <p>
              To the fullest extent the law allows, we are not liable for indirect, incidental, special, consequential or punitive damages, nor for lost
              profits, lost revenue, lost data or business interruption, arising out of your use of the software or this website. Where liability cannot be
              excluded, our total aggregate liability is limited to the amount you paid us for the service giving rise to the claim in the twelve months before
              it — which, for self-hosted use, is nothing.
            </p>
            <p>Nothing here excludes liability that cannot lawfully be excluded, including for fraud or death or personal injury caused by negligence.</p>

            <h2>8. Ending it</h2>
            <p>
              You can stop using the software at any time by deleting it. That's the whole termination process for self-hosted use — there's nothing to cancel,
              no account to close, and nothing to ask us for. For paid services, termination is covered in the written agreement.
            </p>

            <h2>9. Changes to these terms</h2>
            <p>
              We may update these terms; the date at the top will change and the edit is visible in the public history of this site. Continuing to use the site
              or the software after a change means the new terms apply. If a change is material to a paid agreement, we'll tell you directly.
            </p>

            <h2>10. Contact</h2>
            <p>
              Anything unclear: <a href={CONTACT_URL}>hello@twodb.dev</a>. The plugin guide lives at{" "}
              <a href={DOCS_URL} target="_blank" rel="noreferrer">
                github.com/reezpatel/twodb
              </a>
              .
            </p>

            <hr />
            <p>
              See also <Link to="/privacy">Privacy</Link>.
            </p>
          </Prose>
        </Container>
      </Section>
    </>
  );
}
