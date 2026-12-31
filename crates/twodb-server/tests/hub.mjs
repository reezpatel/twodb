// Drives a real browser through the hub. Started by hub.rs with the addresses it needs.
import { browser } from "./browser.mjs";

const { URL_START, CHALLENGE, SETUP, MODELS } = process.env;
await browser(async ({ find, cdp, run, until, see, gone, press, type, key, choose, open, at, picture, copied, control, rpc }) => {
  // The first user.
  // The user icon at the bottom of the ribbon opens workspaces and settings in one menu.
  const user = `${JSON.stringify("Root <b>x</b> · workspaces and settings")}`;
  const userButton = "[data-slot=ribbon-shell] nav button";
  /** Closes the open dialog. It leads to the page of the workspace, where the apps are. */
  const closeDialog = async () => {
    await until("a close button", `!!document.querySelector('[data-slot=dialog-close-x]')`);
    await run(`document.querySelector('[data-slot=dialog-close-x]').click()`);
    await until("the dialog closing", `!document.querySelector("[role=dialog]") && location.pathname.startsWith("/w/")`);
  };
  const menu = "[role=menuitem]";
  const radio = "[role=menuitemradio]";
  await open("/");
  await at("/sign-in");
  await see("Set up this server");
  await picture("setup");
  await type("Your name", "Root <b>x</b>");
  await type("Setup code", "wrong");
  await press("Create account with a passkey");
  await see("This is not the setup code.");
  await type("Setup code", SETUP);
  await press("Create account with a passkey");
  await see("Root <b>x</b>"); // not read as HTML
  // The first page is the Workspaces dialog on the open workspace, at its settings.
  const mine = "Root <b>x</b>'s workspace";
  await until("the Workspaces dialog", `[...document.querySelectorAll("[role=dialog] nav")].some((n) => n.getAttribute("aria-label") === ${JSON.stringify(mine)})`);
  const workspace = await run("location.pathname.split('/')[2]");
  if (!workspace) throw new Error("the first page is not a workspace");
  await until("the menu", `(() => { const m = document.querySelector("aside"); return !m.inert && m.getBoundingClientRect().width > 200 && getComputedStyle(m).opacity === "1"; })()`);
  const dialogNav = "[role=dialog] nav button";

  // Escape and the cross close it, and then nothing covers the apps.
  for (const close of [() => key("Escape"), closeDialog]) {
    await close();
    await at(`/w/${workspace}`);
    await until("the dialog closing", `!document.querySelector("[role=dialog]")`);
    await until("the apps in reach", `(() => { const a = document.querySelector("[data-slot=ribbon-shell] nav a"); const r = a.getBoundingClientRect(); return a.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })()`);
    await press("Your workspaces", "aside button");
    await at(`/workspaces/${workspace}/settings`);
  }

  // Spaces, in the dialog.
  await press("Spaces", dialogNav);
  await at(`/workspaces/${workspace}/spaces`);
  await press("New space");
  await type("Name", "Garden");
  await press("Create");
  await press("Rename Garden");
  await type("Name", "Yard");
  await press("Save");
  await press("Delete Yard");
  await see("Nothing is lost");
  await press("Delete");
  await until("the space being deleted", `!document.querySelector('[aria-label^="Delete Yard"]')`);
  await press("New space");
  await type("Name", "Work");
  await press("Create");
  await see("Work");
  await press("Rename Work");
  await type("Name", "Job");
  await press("Save");
  await see("Job");
  await gone("Work\n");
  await picture("spaces");
  await press("Delete Job");
  await see("Nothing is lost");
  await press("Delete");
  await until("the space being deleted", `!document.querySelector('[aria-label="Delete Job"]')`);

  // An API key works, until it is revoked.
  await press("API keys", dialogNav);
  await at(`/workspaces/${workspace}/keys`);
  await see("No keys yet");
  await press("New key");
  await type("Name", "Script");
  await press("Create");
  await see("Copy it now");
  const apiKey = (await copied()).trim();
  await picture("key");
  await press("Close", "button:not([data-slot=dialog-close-x])");
  if ((await rpc(apiKey, "kernel.me")).result.name !== "Root <b>x</b>") throw new Error("the key does not work");
  await press("Revoke");
  await press("Revoke");
  await see("No keys yet");
  if ((await rpc(apiKey, "kernel.me")).error.data.code !== "key.revoked") throw new Error("the key still works");

  // Later, it asks again.
  await control("/later");
  await press("New key");
  await type("Name", "Later");
  await press("Create");
  await see("Is it you?");
  await press("Cancel");
  await see("This was not confirmed.");
  await press("Create");
  await press("Use a passkey");
  await see("Copy it now");
  await press("Close", "button:not([data-slot=dialog-close-x])");

  // Publish is a plugin inside the same hub. Its old standalone address keeps working.
  await open("/publish?workspace=" + workspace);
  await at(`/w/${workspace}/publish`);
  await see("Ship a folder. Get a fast, reliable home on the web.");
  await until("Publish owns its breadcrumb", `document.querySelector('[aria-label="Where you are"]')?.innerText.replace(/\\s+/g, " ") === "Publish Websites"`);
  await until("Publish is active in the ribbon", `document.querySelector('[aria-label="Apps"] [aria-current]')?.getAttribute("aria-label") === "Publish"`);
  await see("Give your next idea a home");
  await press("New site");
  await see("One home for every version of your static build.");
  await press("Cancel");
  await picture("publish-empty");

  // TwoRouter: an account at a provider.
  await press("TwoRouter", "[aria-label=\"Apps\"] a");
  await see("No connections yet");
  await until("the way at the top", `document.querySelector('[aria-label="Where you are"]').innerText.replace(/\\s+/g, " ") === "TwoRouter Connections"`);
  await until("the title", `document.title.startsWith("Connections · TwoRouter")`);
  const ribbon = '[aria-label="Apps"] a';
  await until("the open app in the ribbon", `document.querySelector('[aria-label="Apps"] [aria-current]').getAttribute("aria-label") === "TwoRouter"`);
  // Home is a card for every app.
  await open(`/w/${workspace}`);
  await until("the cards", `document.querySelectorAll("[data-slot=item-card]").length > 3`);
  await see("Everything in this workspace.");
  if (!(await run(`document.querySelector('[data-slot=item-card] a[href$="/tworouter"]') !== null`))) throw new Error("TwoRouter has no card: " + (await run(`[...document.querySelectorAll('[data-slot=item-card]')].map((c) => c.querySelector('a')?.getAttribute('href')).join(', ')`)));
  await picture("home");
  await press("TwoRouter", "[data-slot=item-card] a");
  await at(`/w/${workspace}/tworouter`);
  await press("TwoRouter", ribbon);
  await see("No connections yet");
  await press("Usage", "aside button");
  await see("Days are in UTC");
  await press("TwoRouter", '[aria-label="Where you are"] a');
  await see("No connections yet");
  await picture("router-empty");
  await press("Add connection");
  await choose("Choose a provider", "Other server with the API of OpenAI");
  await type("Name", "my models");
  await type("Address", MODELS);
  await type("API key", "wrong");
  await picture("router-add");
  await press("Add");
  await see("The name can have up to 60 letters");
  await type("Name", "mine");
  await press("Add");
  await see("Not tested");
  await see("model-000");
  await see("And 20 more");
  await press("Connections", '[aria-label="Where you are"] a');
  await see("Nobody has tried it yet.");
  await picture("router-connections");
  await press("mine", "article a");
  await press("Make model-000 the default");
  await until("the star", `!!document.querySelector('[aria-label="model-000 is the default"]')`);
  await press("Test");
  await see("Does not work");
  await see("Bad key");
  await press("Edit");
  await type("API key", "good");
  await press("Save");
  await see("Not tested");
  await press("Test");
  await see("It works.");
  await run(`(() => { const i = document.querySelector('[aria-label="Search models"]'); i.focus(); })()`);
  await cdp("Input.insertText", { text: "model-119" });
  await see("model-119");
  await until("the others leaving the table", `!document.querySelector("table").innerText.includes("model-000")`);
  await picture("router-connection");

  // Chatting with it.
  await press("Use it", "aside button");
  await see("/api/x/tworouter/v1");
  await type("Message", "hello");
  await press("Send");
  await see("You said <i>hello</i>"); // not read as HTML
  await see("Let me see");
  await picture("router-chat");
  await type("Message", "count");
  await key("Enter");
  await see("0 1 2 3 4");
  await press("Stop");
  await until("the end", `${find} (() => { const l = [...document.querySelectorAll("button")]; return l.some((b) => b.textContent.trim() === "Send"); })()`);
  await press("Usage", "aside button");
  await see("Who and what");
  await see("model-000");
  await see("$0.0082");
  await picture("router-usage");

  // A subscription, as far as it goes without one.
  await press("Connections", "aside button");
  await see("120 models");
  await press("Add connection");
  await choose("Choose a provider", "Claude Code");
  await see("All members of the workspace can use this subscription");
  await press("Next");
  await see("Open the page");
  const page2 = await run(`${find} where().querySelector("a").href`);
  if (!page2.startsWith("https://claude.ai/oauth/authorize?")) throw new Error("it leads to " + page2);
  await type("3. Paste", "http://localhost:53692/callback?code=x&state=y");
  await press("Finish");
  await see("belongs to another sign-in");
  await picture("router-sign-in");
  await press("Cancel");
  await press("mine", "article a");
  await press("More");
  await press("Delete connection");
  await press("Delete");
  await see("No connections yet");

  // The account, from the menu of the user icon.
  await press("Root <b>x</b> · workspaces and settings", userButton);
  await press("Personal settings", menu);
  await at("/settings/account");
  await see("Ways to sign in");
  await press("Passkey");
  await see("This device has a passkey for you already.");
  await press("Make new ones");
  await press("Make new codes");
  await see("Keep these somewhere safe");
  const code = (await copied()).split("\n")[0];
  await press("Close", "button:not([data-slot=dialog-close-x])");
  await see("8 left");
  await press("Enter a code");
  await type("Code", await control("/pair"));
  await press("Next");
  await see("Give “Tablet” access");
  await press("Allow");
  await see("The device is signed in.");
  await picture("account");
  // A new workspace, from the settings of the open one. Closing the dialog lands there.
  await closeDialog();
  await at(`/w/${workspace}`);
  await press("Your workspaces", "aside button");
  await until("the Workspaces dialog again", `[...document.querySelectorAll("[role=dialog] nav")].some((n) => n.getAttribute("aria-label") === ${JSON.stringify(mine)})`);
  await press("New workspace");
  await type("Name", "Family");
  await run(`new Promise((r) => setTimeout(r, 300))`);
  const before = await run(`JSON.stringify({ dialogs: document.querySelectorAll('[role=dialog]').length, inputs: [...document.querySelectorAll('[role=dialog] input')].map((i) => i.value), creates: [...document.querySelectorAll('[role=dialog] button')].filter((b) => b.textContent.trim() === 'Create').map((b) => b.disabled) })`);
  await press("Create");
  await run(`new Promise((r) => setTimeout(r, 1200))`);
  const after = await run(`JSON.stringify({ toasts: [...document.querySelectorAll('[data-slot=toast], [data-slot=toaster] li, [role=status]')].map((t) => t.textContent.trim()).slice(0, 4), dialogs: document.querySelectorAll('[role=dialog]').length, title: document.querySelector('[role=dialog] [data-slot=dialog-title]')?.textContent })`);
  // The dialog covers the ribbon; closing it lands on the open workspace's page, without a dialog.
  await open(`/w/${workspace}`);
  await until("Family known", `document.body.innerText.includes("Family")`, ).catch(() => {});
  await press("Root <b>x</b> · workspaces and settings", userButton);
  await run(`new Promise((r) => setTimeout(r, 500))`);
  const menuItems = await run(`[...document.querySelectorAll('[role=menu] [role=menuitemradio], [role=menu] [role=menuitem]')].map((i) => i.textContent.trim()).join(' | ')`);
  if (!menuItems.includes("Family")) throw new Error("Family is not in the menu: " + menuItems);
  await press("Family", radio);
  await until("Family's Home", `location.pathname.startsWith("/w/") && location.pathname !== ${JSON.stringify(`/w/${workspace}`)} && document.body.innerText.includes("Everything in this workspace.")`);
  const family = await run("location.pathname.split('/')[2]");
  if (!family || family === workspace) throw new Error("Family was not opened: " + family);
  // Its settings, in the dialog: the default workspace, and the name.
  await press("Your workspaces", "aside button");
  await at(`/workspaces/${family}/settings`);
  await until("Family's dialog", `[...document.querySelectorAll("[role=dialog] nav")].some((n) => n.getAttribute("aria-label") === "Family")`);
  await press("Default workspace", "[role=switch]");
  await until("the new default", `document.querySelector('[role=switch][aria-label="Default workspace"]').getAttribute("aria-checked") === "true"`);
  await press("Rename");
  await type("Name", "Our family");
  await press("Save");
  await see("Our family");
  await press("Rename");
  await type("Name", "Family");
  await press("Save");
  await gone("Our family");
  // Its members.
  await press("Members", dialogNav);
  await at(`/workspaces/${family}/members`);
  await press("Add");
  await see("Everybody with an account on this server is a member already.");
  await press("Close", "button:not([data-slot=dialog-close-x])");
  await picture("workspaces");
  // An app in it, from a card on its Home.
  await open(`/w/${family}`);
  await press("TwoRouter", "[data-slot=item-card] a");
  await at(`/w/${family}/tworouter`);
  await see("No connections yet");
  // Switching workspace in the menu keeps the page.
  await press("Root <b>x</b> · workspaces and settings", userButton);
  await press(mine, radio);
  await until("the same page there", `location.pathname === ${JSON.stringify(`/w/${workspace}/tworouter`)}`);
  await see("No connections yet");
  // Also one that does not exist, and an app that is not there.
  await open(`/w/${family}/tworouter/connections/wrong`);
  await see("There is no such connection");
  await open(`/w/${family}/nothing`);
  await see("There is no such app here");
  // Back to Family, and its members in the dialog.
  await press("Root <b>x</b> · workspaces and settings", userButton);
  await press("Family", radio);
  await until("Family", `location.pathname === ${JSON.stringify(`/w/${family}/nothing`)}`);
  await open(`/workspaces/${family}/settings`);
  await until("Family's dialog", `[...document.querySelectorAll("[role=dialog] nav")].some((n) => n.getAttribute("aria-label") === "Family")`);
  await press("Members", dialogNav);
  await at(`/workspaces/${family}/members`);

  // An invite, and somebody else in the same browser.
  await press("Invite");
  await press("Create link");
  await see("Send this link to one person");
  const invite = (await copied()).trim();
  await press("Close", "button:not([data-slot=dialog-close-x])");
  await see("Open invites");
  await picture("members");
  // The server, for super admins, in the submenu of Server settings. The Settings dialog covers the ribbon, so it is closed first.
  const server = async (page) => {
    if (await run(`!!document.querySelector('[role=dialog]')`)) await open(`/w/${family}`);
    await press("Root <b>x</b> · workspaces and settings", userButton);
    await until("Server settings", `${find} (() => { const t = [...document.querySelectorAll("[data-slot=dropdown-menu-sub-trigger]")].find((e) => e.textContent.trim() === "Server settings"); if (!t) return false; t.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" })); return true; })()`);
    await press(page, "[role=menu] [role=menuitem]");
  };
  await server("Users");
  await at("/settings/users");
  await see("Everybody with an account");
  await picture("users");
  await server("Workspaces");
  await at("/settings/workspaces");
  await see("Family");
  await server("Plugins");
  await at("/settings/plugins");
  await see("example");
  await picture("plugins");
  await press("example", "[role=switch]");
  await see("Switch off example?");
  await press("Switch off");
  await see("Off. Its data stays.");
  await server("Log");
  await at("/settings/log");
  await see("plugin.disabled");
  await picture("log");
  await open(`/w/${family}`);
  await press("Root <b>x</b> · workspaces and settings", userButton);
  await press("Sign out", menu);
  await see("Sign in to TwoDB");
  await picture("sign-in");
  await open("/settings/users");
  await at("/sign-in");

  await open(new URL(invite).pathname + new URL(invite).hash);
  await see("Join “Family”");
  if (await run("location.href.includes('invite')")) throw new Error("the invite is still in the address");
  await picture("invite");
  await type("Your name", "Ben");
  await press("Create account with a passkey");
  await see("Ben's workspace");
  // Ben's own workspace opens first. Family is reached by switching to it, then its dialog.
  await until("Ben's dialog", `[...document.querySelectorAll("[role=dialog] nav")].some((n) => n.getAttribute("aria-label") === "Ben's workspace")`);
  await open(`/workspaces/${family}/settings`);
  await until("Family's settings", `[...document.querySelectorAll("[role=dialog] nav")].some((n) => n.getAttribute("aria-label") === "Family")`);
  await gone("New space");
  await press("Members", dialogNav);
  await at(`/workspaces/${family}/members`);
  await see("Invite");
  if (await run(`${find} !!named("button", "Add")`)) throw new Error("a member can add somebody");
  await press("Leave");
  await press("Leave");
  // Back at Ben's own workspace, and Family is nowhere any more.
  await until("Ben's own workspace again", `[...document.querySelectorAll("[role=dialog] nav")].some((n) => n.getAttribute("aria-label") === "Ben's workspace")`);
  await until("Family gone from the dialog", `!document.querySelector('[role=dialog]').innerText.includes("Family")`);
  const bens = await run("location.pathname.split('/')[2]");
  await open(`/w/${bens}`);
  await press("Ben · workspaces and settings", userButton);
  await gone("Family");
  await press("Sign out", menu);
  await see("Sign in to TwoDB");

  // The recovery code, and back to where it began.
  await open("/sign-in?back=/settings/account");
  await press("Lost your passkey?");
  await type("Recovery code", code);
  await press("Use the recovery code");
  await at("/settings/account");
  await see("7 left");

  // Ben is added again, without an invite.
  await open(`/workspaces/${workspace}/members`);
  await press("Add");
  await choose("Choose somebody", "Ben");
  await picture("add");
  await press("Add");
  await see("The person was added.");
  await see("Ben");
  await until("Ben in the list", `document.querySelector('[role=dialog]').innerText.includes("Ben")`);

  // Never to another site.
  await open("/sign-in?back=" + encodeURIComponent("//evil.org/x"));
  await press("Lost your passkey?");
  await type("Recovery code", "wrong");
  await press("Use the recovery code");
  await see("recovery code");
  if ((await run(`sessionStorage.getItem("twodb-back")`)) !== "/") throw new Error("it would go to another site");

  // For an app.
  await open("/sign-in?app=twodb://signed-in&state=xyz&name=Phone&challenge=" + CHALLENGE);
  await see("For “Phone”");
  await press("Lost your passkey?");
  await type("Recovery code", code); // used already
  await press("Use the recovery code");
  await until("the refusal", `!!document.querySelector("[role=alert]")`);
  await press("Use a passkey");
  await see("Which workspaces should “Phone” have?");
  await picture("app");
  await press("Continue");
  await see("You can close this page.");
  await open("/sign-in?app=https://evil.org&challenge=" + CHALLENGE);
  await see("This app may not use this server.");
  await open("/sign-in#invite=wrong");
  await see("This invite does not exist");

  // On a phone.
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await open("/settings/account");
  await see("Ways to sign in");
  if (await run("document.documentElement.scrollWidth > innerWidth")) throw new Error("it is too wide for a phone");
  await picture("phone");
  await open(`/workspaces/${workspace}/members`);
  await see("Ben");
  await picture("phone-workspaces");
  await open(`/w/${workspace}`);
  await see("Everything in this workspace.");
  await picture("phone-home");
  await press("Root <b>x</b> · workspaces and settings", userButton);
  await picture("phone-account");
  await press("Personal settings", menu);
  await see("Ways to sign in");
  // The dialog takes the phone's whole screen; its nav is a row above the page.
  if (await run(`document.querySelector('[role=dialog] nav').getBoundingClientRect().top < document.querySelector('[role=dialog] [data-slot=page-header]').getBoundingClientRect().top`) === false) throw new Error("the nav is not above the page");
  await picture("phone-settings");
  await open(`/w/${workspace}`);
  await press("Show menu");
  await picture("phone-menu");
  await press("Your workspaces", "aside button");
  await until("the dialog on the phone", `!!document.querySelector('[role=dialog]') && !document.querySelector("aside:not([inert])")`);
  await picture("phone-workspaces-dialog");
  await open(`/w/${workspace}`);
  await press("TwoRouter", ribbon);
  await see("No connections yet");
  await until("the open app in sight", `(() => { const r = document.querySelector('[aria-label="Apps"] [aria-current]').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })()`);
  await picture("phone-router");
  await press("Show menu");
  await press("Usage", "aside button");
  await see("Days are in UTC");
  await press("Show menu");
  await press("Connections", "aside button");
  await until("the menu closing", `!!document.querySelector("aside[inert]")`);
  await press("Add connection");
  // The browser sends no keys to a page that is shown as on a phone.
  await until("the field", `${find} !!named("[role=combobox]", "Choose a provider")`);
  await run(`(() => { ${find} named("[role=combobox]", "Choose a provider").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" })); })()`);
  await until("the list", `!!document.querySelector("[role=option]")`);
  await run(`[...document.querySelectorAll("[role=option]")].find((o) => o.textContent.trim() === "OpenAI").click()`);
  await until("OpenAI being chosen", `${find} !!named("[role=combobox]", "OpenAI")`);
  await picture("phone-router-add");
  await press("Cancel");
  await open("/settings/users");
  await see("Everybody with an account");
  await picture("phone-users");
});
