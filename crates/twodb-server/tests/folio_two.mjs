// Two people on one page of Folio. Started by folio.rs.
import { browser } from "./browser.mjs";
import { CTRL, MOUSE, two } from "./folio_tools.mjs";

await browser(async (b) => {
  const { asha, ben } = await two(b);
  const page = await asha.newPage("Together");
  await asha.key("Enter");
  await asha.write("one\ntwo\nthree");
  await asha.untilSaved("three lines", ["text:one", "text:two", "text:three"]);
  await ben.untilSame("the page in the menu of the other", () => ben.treeOf(), ["Together"]);
  await ben.go(page);
  await ben.untilSame("the text", () => ben.shown(), ["one", "two", "three"]);

  // Both write at once on different lines. Nobody's cursor moves, and undo only takes back one's own.
  await asha.into(0);
  await ben.into(2);
  await Promise.all([asha.write(" from Asha"), ben.write(" from Ben")]);
  const both = ["one from Asha", "two", "three from Ben"];
  await asha.untilSame("both, at Asha", () => asha.shown(), both);
  await ben.untilSame("both, at Ben", () => ben.shown(), both);
  await asha.write("!");
  await ben.untilSame("the cursor stayed", () => ben.shown(), ["one from Asha!", "two", "three from Ben"]);
  await ben.write("?");
  await asha.untilSame("the other cursor too", () => asha.shown(), ["one from Asha!", "two", "three from Ben?"]);
  // How much one step takes back depends on how fast it was typed.
  for (let i = 0; i < 4 && (await asha.shown())[0] !== "one"; i++) await asha.key("z", CTRL), await asha.wait(100);
  await asha.untilSame("undone here", () => asha.shown(), ["one", "two", "three from Ben?"]);
  await ben.untilSame("undone there", () => ben.shown(), ["one", "two", "three from Ben?"]);

  // A line above the cursor: it stays in its word.
  await asha.into(0);
  await asha.key("Enter");
  await asha.write("new");
  await ben.untilSame("a new line", () => ben.shown(), ["one", "new", "two", "three from Ben?"]);
  await ben.write("ok");
  await asha.untilSame("written at the same place", () => asha.shown(), ["one", "new", "two", "three from Ben?ok"]);

  /** Cuts the network of Asha, so both write in the same line. */
  const cut = (offline) => asha.cdp("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await asha.cdp("Network.enable");
  const conflict = async (line, mine, theirs) => {
    await cut(true);
    await asha.into(line);
    await asha.write(mine);
    await theirs();
    await cut(false);
    await asha.see(theirs.deletes ? "has deleted this" : "Ben Okri has changed this too:");
  };
  await conflict(0, " mine", async () => (await ben.into(0), ben.write(" theirs"), ben.untilSame("Ben is done", async () => (await ben.saved())[0], "text:one theirs")));
  await asha.see("Not saved: Somebody else has changed the same");
  await asha.see("one theirs");
  await asha.picture("folio-conflict");
  await asha.press("Keep both");
  await ben.untilSame("both versions", () => ben.shown(), ["one theirs", "one mine", "new", "two", "three from Ben?ok"]);
  await asha.isSaved();
  await conflict(2, " A", async () => (await ben.into(2), ben.write(" B"), ben.untilSame("Ben is done", async () => (await ben.saved())[2], "text:new B")));
  await asha.press("Keep mine");
  await ben.untilSame("mine", () => ben.shown(), ["one theirs", "one mine", "new A", "two", "three from Ben?ok"]);
  await conflict(2, " C", async () => (await ben.into(2), ben.write(" D"), ben.untilSame("Ben is done", async () => (await ben.saved())[2], "text:new A D")));
  await asha.press("Keep theirs");
  await asha.untilSame("theirs", () => asha.shown(), ["one theirs", "one mine", "new A D", "two", "three from Ben?ok"]);
  await asha.isSaved();
  // Deleted there while it was written here.
  const remove = async () => {
    await ben.into(3);
    await ben.key("Escape");
    await ben.key("Delete");
    await ben.untilSame("Ben is done", async () => (await ben.saved()).length, 4);
  };
  remove.deletes = true;
  await conflict(3, " still here", remove);
  await asha.picture("folio-deleted");
  await asha.press("Keep it");
  await ben.untilSame("it is back", () => ben.shown(), ["one theirs", "one mine", "new A D", "two still here", "three from Ben?ok"]);

  // The page goes away under the other one. What is written there stays until somebody answers.
  await ben.menu("Together", "Move to trash");
  await asha.see("This page is not here");
  await ben.press("Undo");
  await asha.untilSame("it comes back by itself", () => asha.shown(), ["one theirs", "one mine", "new A D", "two still here", "three from Ben?ok"]);

  // History: who wrote, and an old version comes back for both.
  const versions = () => asha.call("folio.version.list", { page });
  asha.same("no version within ten minutes", (await versions()).length <= 1, true);
}, { width: 1200, ...MOUSE });
