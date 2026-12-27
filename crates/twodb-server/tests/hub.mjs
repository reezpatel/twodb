// Drives a real browser through the hub. Started by hub.rs with the addresses it needs.
import { browser } from "./browser.mjs";

const { URL_START, CHALLENGE, SETUP, MODELS } = process.env;
await browser(async ({ find, cdp, run, until, see, gone, press, type, key, choose, open, at, picture, copied, control, rpc }) => {
  // The first user.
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
  await see("General");
  await at("/workspaces");
  const mine = "Root <b>x</b>'s workspace";
  await until("Publish in the workspace apps", `document.querySelector("main")?.innerText.includes("Publish")`);
  await until("TwoDrive in the workspace apps", `document.querySelector("main")?.innerText.includes("TwoDrive")`);
  await until("the menu", `(() => { const m = document.querySelector("aside"); return !m.inert && m.getBoundingClientRect().width > 200 && getComputedStyle(m).opacity === "1"; })()`);

  // Spaces, on the first page and on that of the workspace.
  await press("New space in " + mine);
  await type("Name", "Garden");
  await press("Create");
  await press(`Rename Garden in ${mine}`);
  await type("Name", "Yard");
  await press("Save");
  await press(`Delete Yard in ${mine}`);
  await see("Nothing is lost");
  await press("Delete");
  await until("the space being deleted", `!document.querySelector('[aria-label^="Delete Yard"]')`);
  await press("Spaces");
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
  await press("API keys");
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
  const workspace = await run("location.pathname.match(/^\\/w\\/([^/]+)/)?.[1]");
  if (!workspace) throw new Error("the current workspace was not found");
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
  await press("Home", "[aria-label=\"Apps\"] a");
  await press("TwoRouter", "[aria-label=\"Apps\"] a");
  await see("No connections yet");
  await until("the way at the top", `document.querySelector('[aria-label="Where you are"]').innerText.replace(/\\s+/g, " ") === "TwoRouter Connections"`);
  await until("the title", `document.title.startsWith("Connections · TwoRouter")`);
  const ribbon = '[aria-label="Apps"] a';
  await until("the open app in the ribbon", `document.querySelector('[aria-label="Apps"] [aria-current]').getAttribute("aria-label") === "TwoRouter"`);
  await press("Home", ribbon);
  await see("Everything in this workspace.");
  await picture("home");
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

  // The account.
  await press("Your account");
  await press("Account", "[role=menuitem]");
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
  await press("Your workspaces", "aside button");
  await until("Home in the ribbon", `document.querySelector('[aria-label="Apps"] [aria-current]').getAttribute("aria-label") === "Home"`);
  await press("New workspace");
  await type("Name", "Family");
  await press("Create");
  await press("Options for Family");
  await press("Make default");
  await until("the new default", `[...document.querySelectorAll("h3")].some((h) => h.textContent.includes("Family") && h.textContent.includes("Default"))`);
  await press("Options for Family");
  await press("Rename");
  await type("Name", "Our family");
  await press("Save");
  await see("Our family");
  await press("Options for Our family");
  await press("Rename");
  await type("Name", "Family");
  await press("Save");
  await gone("Our family");
  await press("Add somebody to Family");
  await see("Everybody with an account on this server is a member already.");
  await press("Close", "button:not([data-slot=dialog-close-x])");
  await picture("workspaces");
  // Another workspace, on the same page.
  await press("Open TwoRouter in Family");
  await see("No connections yet");
  const family = await run("location.pathname");
  await press("Workspace: Family");
  await press(mine, "[role=menuitemradio]");
  await until("the same page there", `location.pathname !== ${JSON.stringify(family)} && location.pathname.endsWith("/tworouter")`);
  await see("No connections yet");
  // Also one that does not exist, and an app that is not there.
  await open(family + "/connections/wrong");
  await see("There is no such connection");
  await open(family.replace("tworouter", "nothing"));
  await see("There is no such app here");
  await press("Home", ribbon);
  await press("Your workspaces", "aside button");
  await press("Members of Family");

  // An invite, and somebody else in the same browser.
  await press("Invite");
  await press("Create link");
  await see("Send this link to one person");
  const invite = (await copied()).trim();
  await press("Close", "button:not([data-slot=dialog-close-x])");
  await see("Open invites");
  await picture("members");
  await press("Users");
  await see("Everybody with an account");
  await picture("users");
  await press("Workspaces");
  await see("Family");
  await press("Plugins");
  await see("example");
  await picture("plugins");
  await press("example", "[role=switch]");
  await see("Switch off example?");
  await press("Switch off");
  await see("Off. Its data stays.");
  await press("Log");
  await see("plugin.disabled");
  await picture("log");
  await press("Your account");
  await press("Sign out", "[role=menuitem]");
  await see("Sign in to TwoDB");
  await picture("sign-in");
  await open("/admin/users");
  await at("/sign-in");

  await open(new URL(invite).pathname + new URL(invite).hash);
  await see("Join “Family”");
  if (await run("location.href.includes('invite')")) throw new Error("the invite is still in the address");
  await picture("invite");
  await type("Your name", "Ben");
  await press("Create account with a passkey");
  await see("Ben's workspace");
  await open("/admin/users");
  await at("/workspaces");
  await gone("New space in Family");
  await press("Members of Family");
  await see("Invite");
  if (await run(`${find} !!named("button", "Add")`)) throw new Error("a member can add somebody");
  await press("Leave");
  await press("Leave");
  await at("/workspaces");
  await gone("Family");
  await press("Your account");
  await press("Sign out", "[role=menuitem]");
  await see("Sign in to TwoDB");

  // The recovery code, and back to where it began.
  await open("/sign-in?back=/account");
  await press("Lost your passkey?");
  await type("Recovery code", code);
  await press("Use the recovery code");
  await at("/account");
  await see("7 left");

  // Ben is added again, without an invite.
  await open("/workspaces");
  await press("Add somebody to Family");
  await choose("Choose somebody", "Ben");
  await picture("add");
  await press("Add");
  await see("The person was added.");
  await see("2 members");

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
  await open("/account");
  await see("Ways to sign in");
  if (await run("document.documentElement.scrollWidth > innerWidth")) throw new Error("it is too wide for a phone");
  await picture("phone");
  await open("/workspaces");
  await see("2 members");
  await picture("phone-workspaces");
  await press("Family");
  await see("Everything in this workspace.");
  await picture("phone-home");
  await press("Your account");
  await picture("phone-account");
  await press("Account", "[role=menuitem]");
  await see("Ways to sign in");
  await press("Show menu");
  await picture("phone-menu");
  await press("Your workspaces", "aside button");
  await until("the menu closing", `!!document.querySelector("aside[inert]")`);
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
  await press("Home", ribbon);
  await press("Show menu");
  await press("Users", "aside button");
  await see("Everybody with an account");
  await until("the menu closing", `!!document.querySelector("aside[inert]")`);
});
