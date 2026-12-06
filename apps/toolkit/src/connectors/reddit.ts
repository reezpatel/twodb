/**
 * Reddit connector. One instance = one Reddit account that is logged in inside a persistent profile of a Browserless
 * connector instance (see browserless.ts). Reddit's OAuth API is no longer available to us, so reads and writes are
 * made as the logged-in user from inside a real browser page (same-origin fetch of reddit.com's JSON endpoints).
 *
 * Login is manual (captcha / 2FA): the instance is `action_required` until someone logs in through the Browserless
 * debugger — see the Browserless `login_info` command. If the session is lost or Reddit challenges the browser, the
 * instance flips back to `action_required` and commands fail with HTTP 409 until it is logged in again. No retries,
 * no automatic login.
 *
 * get_saved_posts deliberately returns link posts (t3) only; Reddit's saved listing also contains comments.
 */
import { ActionRequiredError, type ConnectorTemplate, type ConnectorRuntime, type ConnectorHost, type HealthResult } from "./types.js";

const DEFAULT_PROFILE = "reddit";
/** After a logout/challenge, look again hourly so the instance clears itself once someone has logged in. */
const RECHECK_INTERVAL_MS = 60 * 60_000;

interface RedditPost {
  id?: string;
  name?: string;
  title?: string;
  subreddit?: string;
  subreddit_name_prefixed?: string;
  author?: string;
  permalink?: string;
  url?: string;
  selftext?: string;
  thumbnail?: string;
  created_utc?: number;
  score?: number;
  num_comments?: number;
  over_18?: boolean;
  spoiler?: boolean;
  saved?: boolean;
}

class RedditError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function postOut(post: RedditPost): Record<string, unknown> {
  return {
    id: post.id,
    fullname: post.name ?? (post.id ? `t3_${post.id}` : undefined),
    title: post.title,
    subreddit: post.subreddit,
    subredditPrefixed: post.subreddit_name_prefixed,
    author: post.author,
    permalink: post.permalink ? new URL(post.permalink, "https://www.reddit.com").toString() : undefined,
    url: post.url,
    selftext: post.selftext,
    thumbnail: post.thumbnail,
    createdUtc: post.created_utc,
    score: post.score,
    numComments: post.num_comments,
    over18: post.over_18,
    spoiler: post.spoiler,
    saved: post.saved,
  };
}

/** Accept a base36 id, a t3 fullname, or a Reddit post URL. */
export function postFullname(value: unknown): string {
  const input = String(value ?? "").trim();
  let id = input;
  if (/^https?:\/\//i.test(input)) {
    try {
      id = new URL(input).pathname.match(/\/comments\/([a-z0-9]+)/i)?.[1] ?? "";
    } catch {
      id = "";
    }
  } else {
    id = input.replace(/^t3_/i, "");
  }
  if (!/^[a-z0-9]+$/i.test(id)) throw new RedditError("postId must be a Reddit post id, t3 fullname, or post URL", 400);
  return `t3_${id}`;
}

function pageLimit(value: unknown): number {
  if (value === undefined || value === null || value === "") return 25;
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new RedditError("limit must be an integer between 1 and 100", 400);
  return limit;
}

// ------------------------------------------------------------ browser script ---

/**
 * Runs inside Browserless (Puppeteer). Never throws for expected Reddit conditions; returns { state } instead:
 *   ok         → { me, ...op result }
 *   logged_out → no session in this profile
 *   blocked    → Reddit's bot check / "blocked by network security" is in the way
 */
export const REDDIT_SCRIPT = `
export default async ({ page, context }) => {
  const { op, limit, after, fullname } = context;
  const out = (data) => ({ data, type: "application/json" });
  let nav;
  try { nav = await page.goto("https://www.reddit.com/", { waitUntil: "domcontentloaded", timeout: 30000 }); }
  catch (e) { return out({ state: "error", detail: "could not load reddit.com: " + String(e).slice(0, 160) }); }
  await new Promise((r) => setTimeout(r, 1500));
  const title = await page.title();
  if (/prove your humanity|blocked/i.test(title) || (nav && nav.status() === 403)) return out({ state: "blocked", detail: title || "HTTP 403" });

  const result = await page.evaluate(async (op, limit, after, fullname) => {
    const strip = (t) => t.replace(/<style[\\s\\S]*?<\\/style>/g, " ").replace(/<[^>]*>/g, " ").replace(/\\s+/g, " ").trim().slice(0, 160);
    const call = async (url, init) => {
      const res = await fetch(url, { credentials: "include", ...init });
      const text = await res.text();
      try { return { status: res.status, json: JSON.parse(text) }; } catch { return { status: res.status, text: strip(text) }; }
    };
    const me = await call("/api/me.json");
    if (!me.json) return { state: "blocked", detail: "me.json: HTTP " + me.status + " " + (me.text || "") };
    const name = me.json.name || (me.json.data && me.json.data.name);
    const modhash = me.json.data && me.json.data.modhash;
    if (!name) return { state: "logged_out" };
    if (op === "whoami") return { state: "ok", me: name };

    if (op === "saved") {
      const q = new URLSearchParams({ limit: String(limit), raw_json: "1" });
      if (after) q.set("after", after);
      const r = await call("/user/" + encodeURIComponent(name) + "/saved.json?" + q);
      if (!r.json) return { state: "blocked", detail: "saved.json: HTTP " + r.status + " " + (r.text || "") };
      const d = r.json.data || {};
      return { state: "ok", me: name, after: d.after || null, before: d.before || null, children: (d.children || []).map((c) => ({ kind: c.kind, data: c.data })) };
    }

    if (op === "unsave") {
      if (!modhash) return { state: "logged_out" };
      const r = await call("/api/unsave", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-modhash": modhash }, body: new URLSearchParams({ id: fullname, uh: modhash }) });
      if (r.status === 403 || (!r.json && r.status !== 200)) return { state: "blocked", detail: "unsave: HTTP " + r.status + " " + (r.text || "") };
      if (r.status !== 200) return { state: "error", detail: "unsave: HTTP " + r.status };
      return { state: "ok", me: name };
    }
    return { state: "error", detail: "unknown op " + op };
  }, op, limit, after, fullname);
  return out(result);
};
`;

/**
 * Login session, run detached inside Browserless: opens the login page and waits (up to the session limit) until a human has
 * signed in, then lets cookies flush and exits. Nothing is typed for the user; they drive the page from the debugger.
 */
export const REDDIT_LOGIN_SCRIPT = `
export default async ({ page, context }) => {
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto("https://www.reddit.com/login", { waitUntil: "domcontentloaded" });
  const deadline = Date.now() + context.maxMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 4000));
    let name = null;
    try {
      name = await page.evaluate(async () => {
        const r = await fetch("/api/me.json", { credentials: "include" });
        if (!r.ok) return null;
        const j = await r.json();
        return j.name || (j.data && j.data.name) || null;
      });
    } catch (e) { /* page navigating */ }
    if (name) { await new Promise((r) => setTimeout(r, 4000)); return { data: { loggedInAs: name }, type: "application/json" }; }
  }
  return { data: { loggedInAs: null, timedOut: true }, type: "application/json" };
};
`;

interface ScriptOutput {
  state: "ok" | "logged_out" | "blocked" | "error";
  detail?: string;
  me?: string;
  after?: string | null;
  before?: string | null;
  children?: Array<{ kind?: string; data?: RedditPost }>;
}

function browserOf(config: Record<string, string>): { browser: string; profile: string } {
  const browser = config.browser?.trim();
  if (!browser) throw new RedditError("select a Browserless connector", 400);
  const profile = config.profile?.trim() || DEFAULT_PROFILE;
  return { browser, profile };
}

const LOGIN_HELP = (browserName: string, profile: string) =>
  `Run this connector's start_login command and sign in to Reddit through the debugger it describes (profile "${profile}" of the Browserless connector "${browserName}"), then run check_login or Check health.`;

/** Run the page script in the chosen Browserless instance and translate Reddit conditions into typed errors. */
async function inBrowser(host: ConnectorHost | undefined, config: Record<string, string>, context: Record<string, unknown>): Promise<ScriptOutput> {
  if (!host) throw new RedditError("platform not connected", 503);
  const { browser, profile } = browserOf(config);
  const all = await host.listInstances("browserless");
  const inst = all.find((i) => i.id === browser);
  if (!inst) throw new RedditError("the selected Browserless connector no longer exists — pick another one", 409);
  if (!inst.enabled) throw new RedditError(`Browserless connector "${inst.name}" is disabled`, 409);

  const res = (await host.invokeInstance(browser, "run_script", { code: REDDIT_SCRIPT, profile, context: JSON.stringify(context), timeoutMs: 90_000 })) as {
    result?: { data?: ScriptOutput } | ScriptOutput;
  };
  const out = ((res?.result as { data?: ScriptOutput } | undefined)?.data ?? res?.result) as ScriptOutput | undefined;
  if (!out || typeof out !== "object" || !("state" in out)) throw new RedditError("unexpected answer from the browser script", 502);

  if (out.state === "logged_out") throw new ActionRequiredError(`Not logged in to Reddit. ${LOGIN_HELP(inst.name, profile)}`);
  if (out.state === "blocked")
    throw new ActionRequiredError(`Reddit is challenging this browser (${out.detail ?? "blocked"}). ${LOGIN_HELP(inst.name, profile)}`);
  if (out.state === "error") throw new RedditError(`Reddit: ${out.detail ?? "unknown error"}`, 502);
  return out;
}

// ----------------------------------------------------------------- template ---

export const redditTemplate: ConnectorTemplate = {
  id: "reddit",
  name: "Reddit",
  description:
    'Read an account\'s saved posts with cursor pagination and remove posts from saved. Works through a logged-in browser profile in a Browserless connector — you log in once by hand; if the session is lost the connector shows "action required" until you log in again.',
  icon: "reddit",
  fields: [
    {
      key: "browser",
      label: "Browserless connector",
      type: "select",
      required: true,
      help: "The browser that holds the Reddit login. Create a Browserless connector first.",
      emptyHelp: "No Browserless connector yet — create one first.",
    },
    {
      key: "profile",
      label: "Browser profile",
      optional: true,
      placeholder: DEFAULT_PROFILE,
      help: "Chrome profile inside that browser. Use a different profile per Reddit account.",
    },
  ],
  commands: [
    {
      name: "get_saved_posts",
      description: "Get the logged-in Reddit account's saved posts (not comments), newest first. Pass the returned after cursor to fetch the next page.",
      params: {
        limit: {
          type: "number",
          description: "Number of saved items to request per page, 1–100 (default 25). Pages can contain fewer posts because saved comments are omitted.",
        },
        after: { type: "string", description: "Cursor returned by the previous page; omit for the first page." },
      },
    },
    {
      name: "unsave_post",
      description: "Remove a post from the logged-in Reddit account's saved items.",
      params: {
        postId: { type: "string", description: "Post id, t3 fullname, or Reddit post URL (from get_saved_posts).", required: true },
      },
    },
    {
      name: "start_login",
      description:
        "Start a login session for this account: opens Reddit's login page in the browser profile and waits until you have signed in (by hand, through the Browserless debugger — captchas and 2FA need a human). Returns the tunnel command and debugger URL. When the login is seen, call check_login (or Check health) to finish.",
      params: {},
    },
    {
      name: "check_login",
      description: "Is the login session finished? On success the instance leaves action required immediately.",
      params: { sessionId: { type: "string", description: "From start_login.", required: true } },
    },
    { name: "cancel_login", description: "Abort the login session and release the browser profile.", params: {} },
  ],
  broadcasts: [],
  recheckIntervalMs: RECHECK_INTERVAL_MS,

  async fieldOptions(key, host) {
    if (key !== "browser") return [];
    return (await host.listInstances("browserless")).map((i) => ({ value: i.id, label: `${i.name}${i.enabled ? "" : " (disabled)"}` }));
  },

  async healthCheck(config, host): Promise<HealthResult> {
    browserOf(config);
    if (!host) return { status: "ok" };
    await inBrowser(host, config, { op: "whoami" });
    return { status: "ok" };
  },

  async execute(command, params, rt: ConnectorRuntime) {
    if (command === "get_saved_posts") {
      const limit = pageLimit(params.limit);
      const after = params.after === undefined || params.after === null ? "" : String(params.after).trim();
      const out = await inBrowser(rt.host, rt.config, { op: "saved", limit, after });
      return {
        username: out.me,
        posts: (out.children ?? []).filter((child) => child.kind === "t3" && child.data).map((child) => postOut(child.data!)),
        after: out.after ?? null,
        before: out.before ?? null,
        limit,
      };
    }

    if (command === "unsave_post") {
      const fullname = postFullname(params.postId);
      await inBrowser(rt.host, rt.config, { op: "unsave", fullname });
      return { success: true, postId: fullname.replace(/^t3_/, ""), fullname, saved: false };
    }

    if (command === "start_login" || command === "check_login" || command === "cancel_login") {
      if (!rt.host) throw new RedditError("platform not connected", 503);
      const { browser, profile } = browserOf(rt.config);
      const host = rt.host;
      if (command === "start_login") {
        const started = (await host.invokeInstance(browser, "start_session", {
          code: REDDIT_LOGIN_SCRIPT,
          profile,
          context: JSON.stringify({ maxMs: 14 * 60_000 }),
          ttlMinutes: 15,
        })) as Record<string, unknown>;
        return {
          ...started,
          next: [
            "Open the SSH tunnel (tunnel), then open debuggerUrl in your browser and pick the Reddit page of the running session (or use chrome://inspect).",
            "Sign in to Reddit there, including any captcha/2FA. Don't browse other Reddit pages first.",
            "Then run check_login with the sessionId (or Check health). You do not need to close anything: the session ends by itself once it sees you logged in.",
          ],
        };
      }
      if (command === "cancel_login") return host.invokeInstance(browser, "cancel_session", { profile });
      const sessionId = String(params.sessionId ?? "").trim();
      const info = (await host.invokeInstance(browser, "session_status", { sessionId })) as { running: boolean; result: unknown };
      if (info.running) return { done: false, message: "Still waiting for you to log in." };
      const data = (info.result as { data?: { loggedInAs?: string | null; timedOut?: boolean } } | null)?.data ?? {};
      if (!data.loggedInAs)
        return {
          done: true,
          loggedIn: false,
          message: data.timedOut ? "The login session timed out before a login was seen. Run start_login again." : "The login session ended without a login.",
        };
      await rt.setStatus("ok", null);
      return { done: true, loggedIn: true, username: data.loggedInAs };
    }

    throw new RedditError(`unknown Reddit command "${command}"`, 404);
  },
};
