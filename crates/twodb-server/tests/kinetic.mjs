// Workflows with the real plugin: written by hand, tried, published, started from outside, approved. Started by kinetic.rs.
import { browser } from "./browser.mjs";
import { tools } from "./tacktick_tools.mjs";

await browser(async (b) => {
  const t = tools(b, "kinetic-workspace");
  const { cdp, run, until, see, at, js, wait, same, press, choose, keys, fill, value, has, signUp, call, look, click } = t;
  const inside = "main, [data-slot=app-shell-main]";
  const node = (name) => `[...document.querySelectorAll(".react-flow__node")].find((n) => n.getAttribute("aria-label")?.startsWith(${js(name)}))`;
  /** Into a field that has to be filled in. */
  const need = (name) => `${name} * required`;
  const write = (name, text) => fill(need(name), text);
  const pick = async (search, option) => {
    await until("the list of steps", `document.querySelector("[role=dialog] input[role=combobox]")`);
    await cdp("Input.insertText", { text: search });
    await press(option, "[role=option]");
    await until("the list closing", `!document.querySelector("[role=dialog]")`);
  };
  const saved = () => until("saving", `document.querySelector("[role=status]:not(.sr-only)")?.textContent.startsWith("Saved")`);
  await signUp();

  // From the hub to the first workflow.
  await press("Workflows", "aside button, aside a");
  await at("/kinetic");
  await see("No workflow yet");
  await look("kinetic-empty");
  await press("New workflow", "aside button");
  await fill("Name", "Sort mail");
  await press("Create");
  await see("Choose what starts it");
  await look("kinetic-new");
  await press("Choose what starts it");
  await pick("hand", "By hand");
  await see("Somebody presses Run");
  await press("Add a field");
  await fill("Name of field 1", "amount");
  await choose("Kind of amount", "Number");

  // The step behind it, by the + of the trigger.
  await press("Close the settings");
  await click("the + of the trigger", `${node("By hand")}?.querySelector('[aria-label="Add a step after this"]')`);
  await pick("set values", "Set values");
  await fill("Name", "double", { enter: true });
  await press("Add");
  await fill("Name 1 of Values", "sum");
  await fill("Sum", "{{ trigger.amount * 2 }}");
  await press("Close the settings");
  await click("the + of the step", `${node("double")}?.querySelector('[aria-label="Add a step after this"]')`);
  await pick("approval", "Approval");
  await write("Question", "Is {{ steps.double.sum }} fine?");
  await saved();
  await look("kinetic-editor");

  // Undo takes the question away, and brings it back.
  await press("Close the settings");
  await press("Undo");
  await click("the approval", node("approval"));
  await until("no question", `byName("textarea", "Question * required")?.value === ""`);
  await press("Do it again");
  await until("the question again", `byName("textarea", "Question * required")?.value === "Is {{ steps.double.sum }} fine?"`);

  // A wrong name is told at its field.
  await write("Question", "Is {{ steps.dubble.sum }} fine?");
  await see(`There is no step "dubble".`);
  await write("Question", "Is {{ steps.double.sum }} fine?");
  await until("the problem going away", `!document.body.innerText.includes("dubble")`);
  await saved();

  // The draft is tried with an input.
  await press("Run", "header button");
  await see("It really does everything");
  await fill("Amount", "21");
  await press("Run", "[role=dialog] button");
  await until("waiting", `[...document.querySelectorAll("[data-slot=badge]")].some((x) => x.textContent === "Waiting")`);
  await click("the double", node("double"));
  await until("the result", `document.querySelector('[aria-label="Last result"]')?.innerText.includes("42")`);
  await until("the preview", `document.querySelector('[data-slot=side-panel], [aria-label="Settings of the step"]')?.innerText.includes("42")`);
  await look("kinetic-tried");
  await press("Open the run");
  await until("the run", `location.pathname.startsWith("/kinetic/runs/")`);
  await see("Waiting");
  await look("kinetic-run");
  await press("Approvals", "aside button");
  await see("Is 42 fine?");
  await fill("Note", "Go ahead");
  await look("kinetic-approvals");
  await press("Approve");
  await see("Nothing waits for you");
  await see("“Go ahead”");

  // Published, it says whose access it uses.
  await press("Workflows", "aside button");
  await press("Sort mail", "main button");
  await until("the editor", `!!${node("double")}`);
  await press("Publish", "header button");
  await see("From now on it runs with your access");
  await see("All members can look at its runs");
  await look("kinetic-publish");
  await press("Publish", "[role=dialog] button");
  await see("Same as version 1");
  await see("Asha Rao’s access");

  // A webhook as a second trigger. Its address works once the change is published.
  await press("Trigger", "main button, button");
  await pick("webhook", "Webhook");
  await until("the address", `document.querySelector('pre[aria-label="Address"]')?.textContent.includes("/api/hooks/kinetic/")`);
  const address = await run(`document.querySelector('pre[aria-label="Address"]').textContent.trim()`);
  await saved();
  await see("Draft, differs from version 1");
  await press("Publish", "header button");
  await until("what changes", `[...document.querySelectorAll("[role=dialog] [data-slot=badge]")].some((x) => x.textContent === "New")`);
  await press("Publish", "[role=dialog] button");
  await see("Same as version 2");
  const answer = await fetch(address, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ amount: 5 }) });
  same("the webhook", answer.status, 202);

  // A loop, with a step in it by the keyboard and the list beside the canvas.
  await press("Close the settings");
  await press("List", "button");
  await until("the list", `!!document.querySelector('[role=tree][aria-label="Steps"]')`);
  await press("Step", "button");
  await pick("for each", "For each");
  await write("List", "{{ [1, 2] }}");
  await saved();
  await until("a loop", `!!document.querySelector(".react-flow__node-loop")`);
  await look("kinetic-loop");
  await press("Undo");

  // Code has a real editor.
  await press("Step", "button");
  await pick("javascript", "Code");
  await until("the editor for code", `!!document.querySelector('.cm-content[aria-label="Code"]')`);
  await see("Choose a machine");
  await look("kinetic-code");
  await press("Delete it");

  // An action has a form from the types of the other plugin.
  await press("Step", "button");
  await pick("ticket", "Create a ticket");
  await until("the form", `!!document.querySelector("[data-slot=schema-form]")`);
  await look("kinetic-action");
  await press("Delete it");
  await saved();

  // Settings and versions.
  await press("More about this workflow", "header button");
  await press("Settings", "[role=menuitem]");
  await see("Wait for a machine that is offline");
  await look("kinetic-settings");
  await press("Done");
  await press("More about this workflow", "header button");
  await press("Versions", "[role=menuitem]");
  await see("Version 2");
  await press("Version 1", "[role=dialog] button");
  await press("Bring back version 1");
  await see("The draft is version 1 again.");
  await until("no webhook", `!${node("Webhook")}`);

  // Credentials never come back.
  await press("All workflows");
  await press("Credentials", "aside button");
  await press("New credential", "main button");
  await fill("Name", "GitHub");
  await fill("Servers that may get it", "api.github.com");
  await fill("Secret", "ghp_very_secret");
  await press("Save");
  await see("Only for api.github.com");
  same("the secret is not told", JSON.stringify(await call("kinetic.credential.list")).includes("ghp_very"), false);
  await look("kinetic-credentials");

  // Runs of all workflows, also in the dark and on a phone.
  await press("Runs", "aside button");
  await until("both runs", `document.querySelectorAll("[data-slot=open-row]").length === 2`);
  await look("kinetic-runs");
  await b.dark(true);
  await b.size(390, 844);
  await look("kinetic-runs-phone");
  await click("the first run", `document.querySelector("[data-slot=open-row] button")`);
  await see("Canvas");
  await look("kinetic-run-phone");
  await press("Canvas");
  await until("the canvas", `!!${node("double")}`);
  await look("kinetic-canvas-phone");
  await press("Menu");
  await press("Workflows", "aside button");
  await press("Sort mail", "main button");
  await see("To change it, use a larger window.");
  await look("kinetic-editor-phone");
  void inside, keys, value, has, wait;
});
