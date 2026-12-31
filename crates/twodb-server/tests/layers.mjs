// Two people on a board of Layers while an agent draws. Started by layers.rs.
import { browser } from "./browser.mjs";
import { FLOW, layersTools } from "./layers_tools.mjs";

await browser(async (b) => {
  const t = layersTools(b);
  const { run, until, see, gone, at, open, press, fill, same, untilSame, call, choose, keys, has, hasNot, wait, js, draw, titles, title, part, middle, clickPart, pull, wheel, zoom, value, click, tab } = t;
  await t.signUp();

  // The first board, from the empty page.
  await open("/layers");
  await see("No board yet");
  await press("New board", "main button");
  await fill("Name", "Shop");
  await press("Create");
  await see("Nothing here yet");
  const board = await t.boardId();
  await has("Copy a request for an agent");

  // What an agent draws appears without loading, with a message that can undo it.
  await draw(board, "checkout", { kind: "architecture", title: "Checkout", label: "First draft", text: "## How it pays\n\nThe **API** asks the bank.", data: FLOW });
  await untilSame("the diagram", titles, ["Checkout"]);
  await until("its parts", `${part("Checkout", "api")} && ${part("Checkout", "db")}`);
  await see("Claude Code drew \u201cCheckout\u201d");
  same("only colors of the theme", await run(`getComputedStyle(document.querySelector("[data-slot=scene-view] [role=region]")).getPropertyValue("--layers-paper") !== ""`), true);
  await t.dark(false);

  // Its text, over the board.
  await press("Read the text of Checkout");
  await see("How it pays");
  same("Markdown", await run(`[...document.querySelectorAll("[data-slot=markdown-editor] strong")].some((x) => x.textContent === "API")`), true);
  await press("Close drawer", "[role=dialog] button");
  await until("the text is closed", `!document.querySelector("[data-slot=markdown-editor]")`);

  // A second one makes room; the view stays where it is.
  await draw(board, "people", { kind: "sequence", title: "Who asks whom", data: (await call("layers.guide", { kind: "sequence" })).detail.example });
  await untilSame("two diagrams", titles, ["Checkout", "Who asks whom"]);
  await press("Show all");

  // A click on a part opens a window beside it, with what was said about it.
  const popup = `document.querySelector("[data-slot=scene-popup]")`;
  await clickPart("Checkout", "api");
  await until("the window of the part", `!!${popup} && !!byName("textarea", "Comment")`);
  same("it names the part", await run(`${popup}.querySelector("h3").textContent`), "API");
  // What is typed is kept if the window is closed.
  await fill("Comment", "half a tho");
  await press("Close", "[data-slot=scene-popup] button");
  await until("the window is gone", `!${popup}`);
  await clickPart("Checkout", "api");
  await untilSame("what was typed", () => value("Comment"), "half a tho");
  await fill("Comment", "Please add a cache here");
  await press("Send", "button");
  await until("the comment in the window", `${popup}.querySelectorAll("[data-slot=comment-thread]").length === 1`);
  await untilSame("the field is empty", () => value("Comment"), "");
  const [comment] = await call("layers.comment.list", { board });
  same("on the server", [comment.key, comment.part, comment.part_name, comment.text], ["checkout", "api", "API", "Please add a cache here"]);
  await press("Close", "[data-slot=scene-popup] button");
  await has("1 open comment on API");
  await tab("Comments");
  await see("Please add a cache here");
  await tab("Changes");
  await see("First draft");

  // The agent does it: one request, two diagrams. One undo takes both back.
  await draw(board, "checkout", { request: "r1", label: "Cache added", data: { nodes: [{ key: "cache", name: "Cache" }], arrows: [{ from: "api", to: "cache" }] } });
  await draw(board, "people", { request: "r1", title: "Who asks the cache" });
  await call("layers.comment.finish", { id: comment.id, text: "There is a cache now", agent: "Claude Code" });
  await until("the cache", `!!${part("Checkout", "cache")}`);
  await hasNot("1 open comment on API");
  await untilSame("the new title", titles, ["Checkout", "Who asks the cache"]);
  await tab("Changes");
  await see("Cache added");
  await until("one entry for both", `document.querySelector("[aria-label^=Changes] [data-slot=activity-entry]").innerText.includes("2 new parts")`);
  await click("undo", `[...document.querySelectorAll("[aria-label^=Changes] button")].find((x) => x.textContent.trim() === "Undo")`);
  await until("no cache", `!${part("Checkout", "cache")}`);
  await untilSame("the old title too", titles, ["Checkout", "Who asks whom"]);
  await click("bring back", `[...document.querySelectorAll("[aria-label^=Changes] button")].find((x) => x.textContent.trim() === "Bring back")`);
  await until("the cache again", `!!${part("Checkout", "cache")}`);
  await untilSame("and the title", titles, ["Checkout", "Who asks the cache"]);

  // Moving: with the mouse and with the keys. Only the place changes.
  await press("Show all");
  await wait(100);
  const before = (await call("layers.board.get", { id: board })).diagrams.find((d) => d.key === "people");
  const placed = async () => { const d = (await call("layers.board.get", { id: board })).diagrams.find((d) => d.key === "people"); return [d.x - before.x, d.y - before.y]; };
  const grip = await middle(title("Who asks the cache"));
  const size = parseFloat(await zoom()) / 100;
  await pull(grip, { x: 0, y: 60 });
  await until("saved", `true`);
  let far;
  for (let i = 0; i < 60 && !(far = await placed())[1]; i++) await wait(50);
  if (Math.abs(far[1] - 60 / size) > 60 / size * 0.05 + 2 || Math.abs(far[0]) > 2) throw new Error(`moved by ${far} at ${size}`);
  await run(`${title("Who asks the cache")}.focus()`);
  // Slowly enough that each step is saved while the next ones come; none may be lost.
  for (let i = 0; i < 8; i++) await keys("ArrowDown"), await wait(i % 2 ? 380 : 90);
  await untilSame("moved by keys", placed, [far[0], far[1] + 160]);

  // The view: wheel, Ctrl and wheel, dragging the ground, buttons.
  await press("Show all");
  await wait(100);
  const ground = await middle(`document.querySelector("[data-slot=scene-view] [role=region]")`);
  const first = await middle(part("Checkout", "web"));
  await wheel(ground, 0, 100);
  await untilSame("moved by the wheel", async () => Math.round((await middle(part("Checkout", "web"))).y - first.y), -100);
  const small = parseFloat(await zoom());
  await wheel(ground, 0, -120, 2);
  await until("larger", `parseFloat(document.querySelector("output[aria-label=Size]").textContent) > ${small}`);
  await press("Smaller");
  await press("Show all");
  await untilSame("as before", async () => Math.round((await middle(part("Checkout", "web"))).y), Math.round(first.y));

  // Somebody else is there, and sees everything at once.
  const me = await call("kernel.me");
  const { code } = await call("kernel.invite.create", {});
  const window = await b.another();
  const ben = layersTools(window);
  await window.open("/sign-in#invite=" + code);
  await window.see("Join");
  await window.type("Your name", "Ben Okri");
  await window.press("Create account with a passkey");
  await window.until("Ben in the workspace", `location.pathname !== "/sign-in"`);
  await window.see("workspace");
  await ben.open(`/layers/b/${board}?workspace=${me.workspace}`);
  await ben.untilSame("the board of Asha", ben.titles, ["Checkout", "Who asks the cache"]);
  await until("Ben is here", `!!document.querySelector('[aria-label="Also here"] [title="Ben Okri"]')`);
  await ben.until("Asha is here", `!!document.querySelector('[aria-label="Also here"] [title="Asha Rao"]')`);
  await call("layers.comment.add", { board, text: "Look at this", key: "people" });
  await ben.has("1 open comment on Who asks the cache");
  // The theme is each one's own choice, and counts for all boards.
  const paper = `getComputedStyle(document.querySelector("[data-slot=scene-view] [role=region]")).getPropertyValue("--layers-paper")`;
  const bens = await ben.run(paper);
  await press("Settings");
  await choose("Theme of the diagrams", "Blueprint");
  const blue = await (async () => { const c = await call("layers.board.get", { id: board }); return Object.fromEntries(c.themes.find((x) => x.id === "blueprint").colors).paper; })();
  await untilSame("saved", async () => (await call("layers.preference.get")).theme, "blueprint");
  await open(`/layers/b/${board}`);
  await until("the drawings", `!!${part("Checkout", "api")}`);
  await untilSame("the theme", () => run(paper), blue);
  same("Ben keeps his", await ben.run(paper), bens);

  // The network goes away and comes back.
  await ben.cdp("Network.enable");
  await ben.cdp("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await draw(board, "checkout", { data: { nodes: [{ key: "bank", name: "Bank" }], arrows: [{ from: "api", to: "bank" }] } });
  await until("the bank", `!!${part("Checkout", "bank")}`);
  await ben.cdp("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await ben.until("the bank at Ben too", `!!${ben.part("Checkout", "bank")}`);

  // Names, archive, and deleting while somebody else looks at it.
  await press("More about Shop");
  await press("Rename", "[role=menuitem]");
  await fill("Name", "Shop 2");
  await press("Rename");
  await ben.until("the new name", `document.querySelector("[data-slot=breadcrumb] [aria-current=page]").textContent === "Shop 2"`);
  await ben.tab("Comments");
  await ben.until("the field for a comment", `!!byName("textarea", "Comment")`);
  await press("More about Shop 2");
  await press("Archive", "[role=menuitem]");
  await ben.see("This board is in the archive");
  await ben.until("no field for a comment", `!byName("textarea", "Comment")`);
  await press("More about Shop 2");
  await press("Take out of the archive", "[role=menuitem]");
  await ben.gone("This board is in the archive");
  await press("All boards", "aside button");
  await at(`/w/${me.workspace}/layers`);
  await fill("Find a board", "cache");
  await has("Shop 2", "main a");
  await fill("Find a board", "nothing like this");
  await see("Nothing found");
  await fill("Find a board", "");
  await press("Shop 2", "main a");
  await press("More about Shop 2");
  await press("Delete", "[role=menuitem]");
  await see("are gone for good");
  await press("Delete");
  await see("No board yet");
  await ben.see("This board does not exist");
}, { args: [] });

