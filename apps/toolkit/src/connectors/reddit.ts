/**
 * Reddit connector. One instance = one Reddit account authorized with a
 * permanent OAuth refresh token. Access tokens are obtained on demand, so the
 * instance does not stop working when Reddit's one-hour access tokens expire.
 *
 * Required OAuth scopes: identity (account lookup), history + read (saved
 * listing), and save (unsave). Reddit's saved listing also contains comments;
 * get_saved_posts deliberately returns link posts (t3) only.
 */
import type { ConnectorRuntime, ConnectorTemplate } from "./types.js";

const OAUTH_ROOT = "https://oauth.reddit.com";
const TOKEN_URL = "https://www.reddit.com/api/v1/access_token";
const USER_AGENT = "twodb-toolkit/0.1";

interface RedditListing {
  data?: {
    after?: string | null;
    before?: string | null;
    children?: Array<{ kind?: string; data?: RedditPost }>;
  };
}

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
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function responseError(res: Response): Promise<RedditError> {
  const text = await res.text().catch(() => "");
  try {
    const body = JSON.parse(text) as { error?: string; message?: string; explanation?: string };
    const detail = body.explanation ?? body.message ?? body.error;
    if (detail) return new RedditError(`Reddit: ${detail}`, res.status);
  } catch {
    // Reddit sometimes returns an HTML error page; keep only a short excerpt.
  }
  return new RedditError(`Reddit: ${text.slice(0, 300) || `HTTP ${res.status}`}`, res.status);
}

function required(config: Record<string, string>, key: string): string {
  const value = config[key]?.trim();
  if (!value) throw new RedditError(`${key} is required`, 400);
  return value;
}

async function accessToken(config: Record<string, string>): Promise<string> {
  const clientId = required(config, "clientId");
  const refreshToken = required(config, "refreshToken");
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      authorization: `Basic ${Buffer.from(`${clientId}:${config.clientSecret ?? ""}`).toString("base64")}`,
      "content-type": "application/x-www-form-urlencoded",
      "user-agent": USER_AGENT,
      accept: "application/json",
    },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw await responseError(res);
  const body = (await res.json()) as { access_token?: string; error?: string };
  if (!body.access_token) throw new RedditError(`Reddit did not return an access token${body.error ? `: ${body.error}` : ""}`, 502);
  return body.access_token;
}

async function redditFetch<T>(config: Record<string, string>, path: string, init?: { method?: string; body?: URLSearchParams }): Promise<T> {
  const token = await accessToken(config);
  const res = await fetch(`${OAUTH_ROOT}${path}`, {
    method: init?.method ?? "GET",
    headers: {
      authorization: `Bearer ${token}`,
      "user-agent": USER_AGENT,
      accept: "application/json",
      ...(init?.body ? { "content-type": "application/x-www-form-urlencoded" } : {}),
    },
    body: init?.body,
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw await responseError(res);
  // /api/unsave normally responds with an empty body.
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

async function accountName(config: Record<string, string>): Promise<string> {
  const configured = config.username?.trim().replace(/^\/?u\//i, "");
  if (configured) return configured;
  const me = await redditFetch<{ name?: string }>(config, "/api/v1/me");
  if (!me?.name) throw new RedditError("Reddit did not return the authorized account name", 502);
  return me.name;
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

export const redditTemplate: ConnectorTemplate = {
  id: "reddit",
  name: "Reddit",
  description: "Read an account's saved posts with cursor pagination and remove posts from saved. Uses a permanent Reddit OAuth refresh token.",
  icon: "reddit",
  fields: [
    { key: "clientId", label: "OAuth client ID", required: true, placeholder: "14-character app client ID", help: "Create an app at reddit.com/prefs/apps. A script app is recommended." },
    { key: "clientSecret", label: "OAuth client secret", secret: true, optional: true, placeholder: "Leave empty for an installed app", help: "Required for script and web apps; installed apps have no secret." },
    { key: "refreshToken", label: "OAuth refresh token", secret: true, required: true, help: "Request a permanent token with scopes: identity, history, read, save." },
    { key: "username", label: "Reddit username", optional: true, placeholder: "Auto-detect from OAuth", help: "Optional. Without it, Toolkit looks up the authorized account automatically." },
  ],
  commands: [
    {
      name: "get_saved_posts",
      description: "Get the authorized Reddit account's saved posts (not comments), newest first. Pass the returned after cursor to fetch the next page.",
      params: {
        limit: { type: "number", description: "Number of saved items to request per page, 1–100 (default 25). Pages can contain fewer posts because saved comments are omitted." },
        after: { type: "string", description: "Cursor returned by the previous page; omit for the first page." },
      },
    },
    {
      name: "unsave_post",
      description: "Remove a post from the authorized Reddit account's saved items.",
      params: {
        postId: { type: "string", description: "Post id, t3 fullname, or Reddit post URL (from get_saved_posts).", required: true },
      },
    },
  ],
  broadcasts: [],

  async healthCheck(config) {
    required(config, "clientId");
    required(config, "refreshToken");
    await accountName(config);
  },

  async execute(command, params, rt: ConnectorRuntime) {
    if (command === "get_saved_posts") {
      const limit = pageLimit(params.limit);
      const after = params.after === undefined || params.after === null ? "" : String(params.after).trim();
      const username = await accountName(rt.config);
      const query = new URLSearchParams({ limit: String(limit), raw_json: "1" });
      if (after) query.set("after", after);
      const listing = await redditFetch<RedditListing>(rt.config, `/user/${encodeURIComponent(username)}/saved?${query}`);
      const data = listing?.data;
      return {
        username,
        posts: (data?.children ?? []).filter((child) => child.kind === "t3" && child.data).map((child) => postOut(child.data!)),
        after: data?.after ?? null,
        before: data?.before ?? null,
        limit,
      };
    }

    if (command === "unsave_post") {
      const fullname = postFullname(params.postId);
      await redditFetch<void>(rt.config, "/api/unsave", { method: "POST", body: new URLSearchParams({ id: fullname }) });
      return { success: true, postId: fullname.replace(/^t3_/, ""), fullname, saved: false };
    }

    throw new RedditError(`unknown Reddit command "${command}"`, 404);
  },
};

