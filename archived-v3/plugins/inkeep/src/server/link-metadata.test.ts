import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as net from "node:net";
import { FetchError, fetchLinkMetadata } from "./lib/link-metadata.js";

/** Guards ported as-is from apps/twopin — SSRF protections must keep holding. */

describe("link-metadata SSRF guards", () => {
  const fetch0 = async (url: string) => {
    // resolve without touching the network: assertPublicUrl throws before any fetch for bad hosts
    await fetchLinkMetadata(url).catch((e) => {
      throw e;
    });
  };

  it("rejects non-http(s) protocols", async () => {
    await assert.rejects(fetch0("file:///etc/passwd"), (err: unknown) => err instanceof FetchError && /unsupported protocol/.test(err.message));
    await assert.rejects(fetch0("ftp://example.com"), (err: unknown) => err instanceof FetchError);
  });

  it("refuses loopback and private v4 literals", async () => {
    for (const bad of ["http://127.0.0.1/x", "http://10.0.0.1/x", "http://192.168.1.1/x", "http://172.16.0.1/x", "http://169.254.169.254/latest/meta-data"]) {
      await assert.rejects(fetchLinkMetadata(bad), (err: unknown) => err instanceof FetchError && /private\/loopback/.test(err.message), bad);
    }
  });

  it("refuses private v6 literals", async () => {
    await assert.rejects(fetchLinkMetadata("http://[::1]/x"), (err: unknown) => err instanceof FetchError && /private\/loopback|could not resolve/.test(err.message));
    await assert.rejects(fetchLinkMetadata("http://[::]/x"), (err: unknown) => err instanceof FetchError);
  });

  it("refuses v4-mapped v6 addresses", async () => {
    await assert.rejects(fetchLinkMetadata("http://[::ffff:127.0.0.1]/x"), (err: unknown) => err instanceof FetchError && /private\/loopback|could not resolve/.test(err.message));
  });

  it("accepts a public literal far enough to attempt the fetch (network error, not SSRF refusal)", async () => {
    // 8.8.8.8 is public: the guard passes, the fetch itself may fail — either way it must NOT be the
    // "private/loopback" refusal.
    const err = await fetchLinkMetadata("http://8.8.8.8/").catch((e: unknown) => e as Error);
    if (err instanceof FetchError) assert.ok(!/private\/loopback/.test(err.message));
  });

  it("rejects an unparseable URL", async () => {
    await assert.rejects(fetchLinkMetadata("not a url at all"), (err: unknown) => err instanceof FetchError && /not a valid URL/.test(err.message));
  });
});

describe("isPrivateIp coverage (via net)", () => {
  it("multicast/reserved v4 refused", async () => {
    await assert.rejects(fetchLinkMetadata("http://224.0.0.1/x"), (err: unknown) => err instanceof FetchError);
    await assert.rejects(fetchLinkMetadata("http://0.0.0.0/x"), (err: unknown) => err instanceof FetchError);
  });

  it("net.isIP sanity", () => {
    assert.equal(net.isIPv4("8.8.8.8"), true);
    assert.equal(net.isIP("example.com"), 0);
  });
});

