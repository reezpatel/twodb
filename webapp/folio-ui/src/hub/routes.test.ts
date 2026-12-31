import assert from "node:assert/strict";
import { test } from "node:test";
import type { Space, SpaceId } from "@twodb/app-kit/lib";
import { sectionsOf, type FolioSection } from "./sections.ts";
import { activeSection, forwardedAddress, sectionPath, withSection } from "./routes.ts";

const space = (id: string, name: string): Space => ({ id: id as SpaceId, name });
const spaces = [space("one", "Personal"), space("two", "Work")];

test("one default section per space, with custom names and hidden defaults", () => {
  const all = sectionsOf(spaces, { sections: [], defaults: {} });
  assert.deepEqual(all.map((s) => [s.id, s.name, s.space]), [["space-one", "Personal", "one"], ["space-two", "Work", "two"]]);
  const changed = sectionsOf(spaces, { sections: [{ id: "extra", name: "Projects", space: "two" }], defaults: { one: { name: "Notes" }, two: { deleted: true } } });
  assert.deepEqual(changed.map((s) => [s.id, s.name, s.space]), [["space-one", "Notes", "one"], ["extra", "Projects", "two"]]);
  assert.equal(sectionsOf(spaces, { sections: [{ id: "foreign", name: "Other", space: "other" }], defaults: {} }).some((s) => s.id === "foreign"), false);
});

test("the space in a link owns the active section unless a valid custom section is named", () => {
  const all = sectionsOf(spaces, { sections: [{ id: "custom", name: "Projects", space: "one" }], defaults: {} });
  assert.equal(activeSection(all, "/w/me/folio", "/w/me/folio/one", null)?.id, "space-one");
  assert.equal(activeSection(all, "/w/me/folio", "/w/me/folio/two", null)?.id, "space-two");
  assert.equal(activeSection(all, "/w/me/folio", "/w/me/folio/one/p/page", "custom")?.id, "custom");
  // A section of another space is never allowed to combine content.
  assert.equal(activeSection(all, "/w/me/folio", "/w/me/folio/one/p/page", "space-two")?.space, "one");
});

test("section and new-page paths never combine spaces", () => {
  const section: FolioSection = { id: "product", name: "Product", space: "one" };
  assert.equal(sectionPath("/w/me/folio", section), "/w/me/folio/one?section=product");
  assert.equal(sectionPath("/w/me/folio", section, "/new"), "/w/me/folio/one/new?section=product");
});

test("every in-space navigation retains the section and its other query values", () => {
  assert.equal(withSection("/w/me/folio/one", "/p/page", "product"), "/w/me/folio/one/p/page?section=product");
  assert.equal(withSection("/w/me/folio/one", "/search?text=hello", "product"), "/w/me/folio/one/search?text=hello&section=product");
  assert.equal(withSection("/w/me/folio/one", "/p/page?row=row#block", "product"), "/w/me/folio/one/p/page?row=row&section=product#block");
  assert.equal(withSection("/w/me/folio/one", "/p/page?section=space-one", "custom"), "/w/me/folio/one/p/page?section=custom");
});

test("legacy links keep their space, page, queries and hash", () => {
  assert.equal(forwardedAddress("/folio/space/p/page", "?workspace=work&row=one", "#block", "work"), "/w/work/folio/space/p/page?row=one#block");
  assert.equal(forwardedAddress("/folio/", "", "", "work"), "/w/work/folio");
});

