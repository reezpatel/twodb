// The chat with the agent of a board, and how it is set up. Started by layers.rs, with a model that follows a script.
import { browser } from "./browser.mjs";
import { FLOW, layersTools } from "./layers_tools.mjs";

const { CONTROL } = process.env;
/** At this message of Asha, the model does one line in each round. */
const script = async (sentence, ...lines) => {
  const r = await fetch(CONTROL + "script", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify([`Asha Rao: ${sentence}`, lines.join("\n")]) });
  if (!r.ok) throw new Error(await r.text());
};

await browser(async (b) => {
  const t = layersTools(b);
  const { cdp, run, until, see, at, open, press, fill, same, untilSame, call, choose, keys, gone, look, titles, part } = t;
  await t.signUp();
  await open("/layers");
  await see("No board yet");
  await press("New board", "main button");
  await fill("Name", "Shop");
  await press("Create");
  await see("Nothing here yet");
  const board = await t.boardId();

  const write = async (text) => {
    await until("the field", `[...document.querySelectorAll("aside textarea")].some((e) => e.checkVisibility())`);
    await run(`[...document.querySelectorAll("aside textarea")].find((e) => e.checkVisibility()).focus()`);
    await cdp("Input.insertText", { text });
    await keys("Enter");
  };
  // Without a model, the agent says what is missing.
  await see("Ask the agent");
  await write("Hello");
  await see("The agent has no model yet");
  await call("tworouter.connections.create", { name: "fake", provider: "fake", base_url: null, fields: { api_key: "k" }, default_model: "big" });

  // It draws while one looks, and the drawing appears.
  const input = { key: "checkout", kind: "architecture", title: "Checkout", data: FLOW, label: "First draft" };
  await script("Please draw the shop", `call put_diagram ${JSON.stringify(input)}`, "say I drew **the checkout**.");
  await write("Please draw the shop");
  await see("I drew the checkout.");
  await untilSame("the diagram", titles, ["Checkout"]);
  await until("its parts", `!!${part("Checkout", "api")}`);
  await see("Layers agent drew \u201cCheckout\u201d");
  await look("layers-chat");

  // A question, answered in the chat.
  await script("Add a store", "ask Which kind of store?", "say It will be a database.");
  await write("Add a store");
  await see("Which kind of store?");
  await look("layers-chat-question");
  await press("yes");
  await run(`[...document.querySelectorAll("aside button")].find((b) => /^(Answer|Send)$/.test(b.textContent.trim()))?.click()`);
  await see("It will be a database.");

  // Setting it up: for this board only.
  await press("Set up the agent");
  await see("Set up for");
  await look("layers-agent");
  await choose("Set up for", "Only \u201cShop\u201d");
  await fill("Instructions", "Name everything in German.");
  await press("Save");
  await untilSame("the dialog is closed", () => run(`!!document.querySelector("[role=dialog]")`), false);
  const setup = await call("layers.agent.get", { board });
  same("saved for the board", [setup.board.instructions, setup.workspace.instructions], ["Name everything in German.", null]);

  // Forgotten for everybody.
  await press("Forget this conversation");
  await press("Forget");
  await see("Ask the agent");
  await gone("I drew the checkout.");
  await t.dark(true);
  await t.wait(300);
  await look("layers-chat-dark");
  // As on a phone: the panel lies over the board.
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await open(`/layers/b/${board}`);
  await press("Chat, text, comments and changes");
  await t.tab("Chat");
  await see("Ask the agent");
  same("nothing is wider than the phone", await run(`document.documentElement.scrollWidth <= 390`), true);
  await look("layers-chat-phone");
});
