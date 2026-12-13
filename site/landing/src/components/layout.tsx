import { Link, NavLink, Outlet, useLocation } from "react-router";
import { useEffect } from "react";
import { Code2 } from "lucide-react";
import { Button, SiteNav, SiteFooter, Wordmark } from "@twodb/blocks";
import { CONTACT_URL, DOCKER_URL, DOCS_URL, GITHUB_URL } from "../data/links";

const NAV = [
  { label: "Features", href: "/features" },
  { label: "Pricing", href: "/#pricing" },
  { label: "Platform", href: "/#platform" },
  { label: "Docs", href: DOCS_URL },
];

function ScrollToTop() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (hash) {
      const el = document.getElementById(hash.slice(1));
      if (el) {
        el.scrollIntoView({ block: "start" });
        return;
      }
    }
    window.scrollTo({ top: 0 });
  }, [pathname, hash]);
  return null;
}

export function Layout() {
  return (
    <div className="flex min-h-screen flex-col">
      <ScrollToTop />
      <SiteNav
        wordmark={<Wordmark as={Link} to="/" />}
        links={NAV}
        renderLink={(l, className) =>
          l.href.startsWith("http") ? (
            <a href={l.href} className={className} target="_blank" rel="noreferrer">
              {l.label}
            </a>
          ) : (
            <NavLink to={l.href} className={className} end={l.href === "/"} data-active={undefined}>
              {l.label}
            </NavLink>
          )
        }
        secondary={
          <Button asChild variant="ghost" size="sm">
            <a href={GITHUB_URL} target="_blank" rel="noreferrer">
              <Code2 /> GitHub
            </a>
          </Button>
        }
        action={
          <Button asChild size="sm">
            <a href={DOCKER_URL}>Deploy with Docker</a>
          </Button>
        }
      />
      <main className="flex-1">
        <Outlet />
      </main>
      <SiteFooter
        tagline="Your second brain, on your own machine. Free to self-host."
        columns={[
          {
            heading: "Product",
            links: [
              { label: "Features", href: "/features" },
              { label: "Pricing", href: "/#pricing" },
              { label: "Platform", href: "/#platform" },
              { label: "Deploy", href: "/#deploy" },
            ],
          },
          {
            heading: "Developers",
            links: [
              { label: "Plugin guide", href: DOCS_URL },
              { label: "GitHub", href: GITHUB_URL },
              { label: "Design system", href: "/#design" },
            ],
          },
          {
            heading: "Company",
            links: [
              { label: "Support & hosting", href: "/#pricing" },
              { label: "Contact", href: CONTACT_URL },
              { label: "Privacy", href: "/privacy" },
              { label: "Terms", href: "/terms" },
            ],
          },
        ]}
        renderLink={(l, className) =>
          l.href.startsWith("http") || l.href.startsWith("mailto:") ? (
            <a href={l.href} className={className} target="_blank" rel="noreferrer">
              {l.label}
            </a>
          ) : (
            <Link to={l.href} className={className}>
              {l.label}
            </Link>
          )
        }
        note={
          <span>
            Free to self-host. No account. No sales call. &nbsp;·&nbsp; We don't claim certifications we don't have — we publish the architecture so you can
            audit it instead of trusting a badge.
          </span>
        }
      />
    </div>
  );
}
