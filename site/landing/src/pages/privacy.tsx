import { Link } from "react-router";
import { Container, Cue, Display, Lede, Prose, Section } from "@twodb/blocks";
import { CONTACT_URL, GITHUB_URL } from "../data/links";
import { usePageMeta } from "../components/use-page-meta";

const UPDATED = "13 December 2026";

export function PrivacyPage() {
  usePageMeta(
    "Privacy — twodb",
    "twodb is software you run yourself. This site has no analytics, no cookies and no tracking. Here is exactly what is collected and where it lives.",
  );

  return (
    <>
      <Section grid padding="md">
        <Container width="narrow" className="flex flex-col gap-6">
          <Cue items={["Privacy", `Updated ${UPDATED}`]} />
          <Display as="h1" size="hero">
            We don't have your data.
          </Display>
          <Lede size="lg">
            twodb is software you download and run on your own machine. We don't host it, we don't log in to it, and we can't see what's in it. That makes this
            the shortest privacy policy we could honestly write.
          </Lede>
        </Container>
      </Section>

      <Section padding="md">
        <Container width="narrow">
          <Prose>
            <h2>The short version</h2>
            <ul>
              <li>
                This website has <strong>no analytics, no advertising pixels, no cookies and no tracking scripts</strong>.
              </li>
              <li>
                When you run twodb yourself, <strong>all of your data stays on your machine</strong>. We have no access to it and no way to obtain it.
              </li>
              <li>If you email us, we have your email. That's it.</li>
              <li>We do not sell, rent or share personal data. There is nothing to sell.</li>
            </ul>

            <h2>1. This website</h2>
            <p>
              The site you're reading is a static set of pages. It sets no cookies and stores nothing in your browser beyond what your browser caches on its
              own. There is no analytics service, no session recording, no A/B testing framework and no third-party script of any kind.
            </p>
            <p>
              Our web server keeps standard access logs — IP address, timestamp, requested path, user agent — for the operational purpose of serving pages and
              detecting abuse. These logs are retained for a short period and then deleted. They are not used to profile you, and they are not joined with any
              other data.
            </p>

            <h3>Fonts and assets</h3>
            <p>Fonts and styles are served from this site itself, not from a font CDN. Loading a page here does not tell a third party that you visited it.</p>

            <h3>Links to other sites</h3>
            <p>
              We link to GitHub and to our documentation. Once you follow one of those links you are on someone else's site and their privacy policy applies,
              not ours.
            </p>

            <h2>2. When you run twodb yourself</h2>
            <p>
              Self-hosted twodb runs entirely on hardware you control. Your notes, files, tasks, mail, calendar, finances, meeting transcripts and everything
              else live in a database and a storage bucket that you own. <strong>We cannot read them.</strong> There is no telemetry phone-home, no licence
              check and no remote kill switch.
            </p>
            <p>Two things do leave your machine, and only because you configure them:</p>
            <ul>
              <li>
                <strong>Model providers.</strong> When you use an AI feature, the request goes from your server to whichever model provider you connected in Two
                Router, using your key. What you send is governed by that provider's terms. You choose the provider, and you can run a local model instead if
                you'd rather nothing leaves at all.
              </li>
              <li>
                <strong>Anything you point it at.</strong> Webhooks, API connectors, mail servers, package registries — the endpoints you configure will receive
                the requests you configure them to receive. That's your call, made in your admin interface.
              </li>
            </ul>
            <p>
              Your secrets — provider keys, mail credentials, storage keys — are encrypted at rest by the console with a key that never leaves your host, and
              are never exposed to the apps running on top of it.
            </p>

            <h2>3. If we host it for you</h2>
            <p>
              Hosted twodb is a paid service where we run an instance on your behalf. In that case we are a processor for the data inside that instance and we
              will publish a separate, more detailed agreement covering where it is stored, who can reach it, how it is backed up, how long it is kept after you
              leave, and how to export it. Until that agreement exists and is signed, we don't offer the service.
            </p>

            <h2>4. When you contact us</h2>
            <p>
              If you email us for support or a sales question, we keep the message and our reply so we can continue the conversation and remember what we
              agreed. We don't add you to a marketing list you didn't ask for, and we don't share the thread with anyone outside the people answering it.
            </p>

            <h2>5. Your rights</h2>
            <p>
              For data we actually hold — essentially, correspondence you sent us — you can ask us what we have, ask for a copy, ask us to correct it, or ask us
              to delete it, and we'll do it. Write to <a href={CONTACT_URL}>hello@twodb.dev</a>.
            </p>
            <p>For data inside your own instance, you don't need us: it's your database. Export it, back it up, or delete the container.</p>

            <h2>6. Children</h2>
            <p>This site and the software are not directed at children, and we don't knowingly collect information from them.</p>

            <h2>7. Changes</h2>
            <p>
              If this policy changes we'll update the date at the top of the page. Because the source for this site is public, the change itself is visible in
              the history — you don't have to take our word for what changed.
            </p>

            <h2>8. Contact</h2>
            <p>
              Questions about any of this: <a href={CONTACT_URL}>hello@twodb.dev</a>. Or open an issue on{" "}
              <a href={GITHUB_URL} target="_blank" rel="noreferrer">
                GitHub
              </a>{" "}
              where the answer is public too.
            </p>

            <hr />
            <p>
              See also <Link to="/terms">Terms of service</Link>.
            </p>
          </Prose>
        </Container>
      </Section>
    </>
  );
}
