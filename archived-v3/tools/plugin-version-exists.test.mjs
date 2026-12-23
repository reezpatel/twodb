import assert from "node:assert/strict";
import test from "node:test";
import { hasPublishedVersion } from "./plugin-version-exists.mjs";

test("GitHub package retries match a semantic version in the paginated version list", () => {
  assert.equal(
    hasPublishedVersion(
      [
        { id: 123, name: "1.0.26" },
        { id: 124, name: "1.0.27" },
      ],
      "1.0.27",
    ),
    true,
  );
  assert.equal(hasPublishedVersion([{ id: 123, name: "1.0.26" }], "1.0.27"), false);
  assert.equal(hasPublishedVersion([], "1.0.27"), false);
});
