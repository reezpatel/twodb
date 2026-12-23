import { Schema } from "effect";
import { fail } from "../errors.js";

const source = Schema.String.pipe(Schema.minLength(1), Schema.maxLength(300));
const destination = Schema.String.pipe(Schema.minLength(1), Schema.maxLength(2000));
const rewriteRule = Schema.Struct({ source, destination });
const redirectRule = Schema.Struct({
  source,
  destination,
  type: Schema.optional(Schema.Literal(301, 302, 307, 308)),
});

/**
 * Per-version serving config (Firebase-Hosting-like). Sources are globs matched against the URL path:
 *   `**` any depth, `*` one segment part, `?` one char, `{a,b}` alternatives, `:name` one named segment
 *   (usable in redirect destinations as `:name`).
 * Order of evaluation: redirects -> static file -> rewrites -> 404 page.
 */
export const SiteConfigSchema = Schema.Struct({
  /** Single-page-app shortcut: appends a catch-all rewrite to `/index.html`. */
  spa: Schema.optional(Schema.Boolean),
  /** Serve `/about` for `about.html` and redirect `/about.html` -> `/about`. */
  cleanUrls: Schema.optional(Schema.Boolean),
  /** true: `/docs` -> `/docs/`; false: `/docs/` -> `/docs`; unset: both work. */
  trailingSlash: Schema.optional(Schema.Boolean),
  rewrites: Schema.optional(Schema.Array(rewriteRule).pipe(Schema.maxItems(100))),
  redirects: Schema.optional(Schema.Array(redirectRule).pipe(Schema.maxItems(100))),
  headers: Schema.optional(
    Schema.Array(
      Schema.Struct({
        source,
        headers: Schema.Array(
          Schema.Struct({
            key: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(100), Schema.pattern(/^[A-Za-z0-9-]+$/)),
            value: Schema.String.pipe(Schema.maxLength(2048)),
          }),
        ).pipe(Schema.maxItems(30)),
      }),
    ).pipe(Schema.maxItems(100)),
  ),
  /** File served (with status 404) when nothing matches. Default `404.html`. */
  notFoundPage: Schema.optional(Schema.String.pipe(Schema.maxLength(300))),
});

export type SiteConfig = typeof SiteConfigSchema.Type;

const decodeConfig = Schema.decodeUnknownSync(SiteConfigSchema);

/** Throws a typed `invalid_config` failure carrying the first validation issue, never the raw payload. */
export function parseSiteConfig(raw: unknown): SiteConfig {
  try {
    return decodeConfig(raw ?? {});
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0]!.slice(0, 400) : "invalid config";
    throw fail("invalid_config", `serving config is invalid: ${message}`);
  }
}
