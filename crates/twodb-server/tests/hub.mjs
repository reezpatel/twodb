// Drives a real browser through the hub. Started by hub.rs with the addresses it needs.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const { CHROMIUM, URL_START, CONTROL, CHALLENGE, SETUP, FOLDER, PICTURES, MODELS } = process.env;
const chrome = spawn(CHROMIUM, ["--headless=new", "--no-sandbox", "--disable-gpu", "--window-size=1280,900", "--remote-debugging-port=0", "--user-data-dir=" + FOLDER, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const end = (code) => {
  chrome.on("exit", () => process.exit(code));
  chrome.kill();
};
const problems = [];
try {
  const port = await new Promise((ok, no) => {
    let text = "";
    chrome.stderr.on("data", (d) => ((text += d), text.match(/127\.0\.0\.1:(\d+)/) && ok(text.match(/127\.0\.0\.1:(\d+)/)[1])));
    chrome.on("exit", () => no(new Error("the browser does not start: " + text)));
  });
  const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((p) => p.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok) => (ws.onopen = ok));
  let last = 0;
  const waiting = new Map();
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) waiting.get(m.id)(m);
    if (m.method === "Runtime.exceptionThrown") problems.push(m.params.exceptionDetails.exception?.description);
    if (m.method === "Log.entryAdded" && m.params.entry.source === "security") problems.push(m.params.entry.text);
  };
  const cdp = (method, params = {}) =>
    new Promise((ok, no) => {
      waiting.set(++last, (m) => (m.error ? no(new Error(method + ": " + m.error.message)) : ok(m.result)));
      ws.send(JSON.stringify({ id: last, method, params }));
    });
  const run = async (expression) => (await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true })).result.value;
  const until = async (what, expression) => {
    for (let i = 0; i < 100; i++) {
      if (await run(expression).catch(() => false)) return;
      await new Promise((ok) => setTimeout(ok, 50));
    }
    throw new Error(what + " did not happen. The page says: " + (await run("document.body.innerText")));
  };
  const see = (text) => until(`"${text}"`, `document.body.innerText.includes(${JSON.stringify(text)})`);
  const gone = (text) => until(`"${text}" going away`, `!document.body.innerText.includes(${JSON.stringify(text)})`);
  // The topmost dialog, if there is one.
  const find = `(() => {
    window.where = () => [...document.querySelectorAll('[role=dialog],[role=menu]')].filter((d) => d.dataset.state !== "closed").pop() ?? document.body;
    window.named = (what, text) => [...where().querySelectorAll(what)].find((b) => (b.getAttribute("aria-label") ?? b.textContent).trim() === text && !b.disabled);
  })();`;
  const press = async (text, what = "button, a, [role=menuitem]") => {
    await until(`a button "${text}"`, `${find} !!named(${JSON.stringify(what)}, ${JSON.stringify(text)})`);
    // A click by a script also reaches what nobody can see.
    await until(`"${text}" being visible`, `${find} (() => { const b = named(${JSON.stringify(what)}, ${JSON.stringify(text)}); return !!b && !b.closest("[inert]") && b.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && b.getBoundingClientRect().width > 0; })()`);
    // Menus open when the pointer goes down.
    await run(`(() => { ${find} const b = named(${JSON.stringify(what)}, ${JSON.stringify(text)}); b.scrollIntoView({ block: "center" });
      if (b.getAttribute("aria-haspopup") === "menu") b.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, ctrlKey: false })); else b.click(); })()`);
  };
  const type = async (label, text) => {
    const field = `(() => { ${find} const l = [...where().querySelectorAll("label")].find((l) => l.textContent.startsWith(${JSON.stringify(label)})); return l && document.getElementById(l.htmlFor); })()`;
    await until(`a field "${label}"`, `!!${field}`);
    await run(`(() => { const f = ${field}; f.focus(); f.select(); })()`);
    await cdp("Input.insertText", { text });
  };
  const key = async (key) => {
    const code = { Enter: 13, Home: 36, ArrowDown: 40 }[key];
    for (const type of ["rawKeyDown", "keyUp"]) await cdp("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: code });
  };
  // With the keyboard, as these lists do not open for a click made by a script.
  const choose = async (now, text, after = text) => {
    await until(`a list "${now}"`, `${find} (() => { const l = named("[role=combobox]", ${JSON.stringify(now)}); l?.focus(); return !!l; })()`);
    const at = `document.activeElement.role === "option"`;
    // A dialog that is just opening may take the focus back.
    for (let i = 0; i < 5 && !(await run(at)); i++) {
      await run(`(() => { ${find} named("[role=combobox]", ${JSON.stringify(now)})?.focus(); })()`);
      await key("Enter");
      await new Promise((ok) => setTimeout(ok, 200));
    }
    await until("the list opening", at);
    await key("Home"); // it opens at the one chosen now
    await new Promise((ok) => setTimeout(ok, 50));
    for (let i = 0; i < 60 && !(await run(`${at} && document.activeElement.textContent.trim() === ${JSON.stringify(text)}`)); i++) {
      await key("ArrowDown");
      await new Promise((ok) => setTimeout(ok, 50));
    }
    await key("Enter");
    await until(`"${text}" being chosen`, `${find} !!named("[role=combobox]", ${JSON.stringify(after)})`);
  };
  const open = async (path) => {
    await run("window.old = true");
    await cdp("Page.navigate", { url: URL_START + path });
    await until("the page", "!window.old && document.readyState === 'complete' && !!document.querySelector('main')");
  };
  const at = (path) => until("the address " + path, `location.pathname === ${JSON.stringify(path)}`);
  const picture = async (name) => {
    await new Promise((ok) => setTimeout(ok, 300)); // until it stops moving
    // Nothing may be cut off, stick out, or lie on something else.
    const wrong = await run(`(() => {
      const out = [];
      if (document.documentElement.scrollWidth > innerWidth) out.push("the page is too wide");
      const box = [...document.querySelectorAll("[role=dialog], [role=menu]")].filter((d) => d.dataset.state !== "closed").pop() ?? document.querySelector("[data-mode=overlay]:not([inert])") ?? document.body;
      const all = [...box.querySelectorAll("button, input, a, [role=switch], [role=menuitem]")].filter((e) => e.checkVisibility() && !e.closest("[inert]"));
      for (const e of all) {
        const r = e.getBoundingClientRect();
        if (r.bottom < 0 || r.top > innerHeight || !r.width) continue;
        const name = e.getAttribute("aria-label") ?? e.textContent;
        if (r.left < 0 || r.right > innerWidth) out.push(name + " sticks out");
        if (e.tagName === "BUTTON" && e.scrollWidth > e.clientWidth + 1 && !e.querySelector(".truncate")) out.push(name + " is cut off");
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        const top = y > 0 && y < innerHeight && document.elementFromPoint(x, y);
        if (top && !e.contains(top) && !top.contains(e) && !top.closest("[data-slot=toaster]")) out.push(name + " is covered by " + (top.dataset.slot ?? top.tagName));
      }
      return out.join("; ");
    })()`);
    if (wrong) throw new Error(name + ": " + wrong);
    if (!PICTURES) return;
    mkdirSync(PICTURES, { recursive: true });
    writeFileSync(`${PICTURES}/${name}.png`, Buffer.from((await cdp("Page.captureScreenshot")).data, "base64"));
  };
  const copied = () => run(`${find} where().querySelector("pre").textContent`);
  const control = async (what) => (await fetch(CONTROL + what, { method: "POST" })).text();
  const rpc = async (key, method) => (await (await fetch(URL_START + "/api/rpc", { method: "POST", headers: { authorization: "Bearer " + key }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method }) })).json());

  await cdp("Runtime.enable");
  await cdp("Log.enable");
  await cdp("Page.enable");
  await cdp("WebAuthn.enable");
  const options = { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true };
  await cdp("WebAuthn.addVirtualAuthenticator", { options });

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

  // TwoRouter: an account at a provider.
  await press("Your workspaces", "aside button");
  await press(`Open TwoRouter in ${mine}`);
  await see("No connections yet");
  await until("the way at the top", `document.querySelector('[aria-label="Where you are"]').innerText.replace(/\\s+/g, " ") === ${JSON.stringify(mine + " TwoRouter Connections")}`);
  await until("the title", `document.title.startsWith("Connections · TwoRouter")`);
  await press(mine, "nav a");
  await see("Everything in this workspace.");
  await picture("home");
  await press("Open Usage");
  await see("Days are in UTC");
  await press("TwoRouter", "nav a");
  await see("No connections yet");
  await picture("router-empty");
  await press("Add");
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
  await gone("model-000");
  await picture("router-connection");

  // Chatting with it.
  await press("Use it");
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
  await press("Usage");
  await see("Latest requests");
  await see("mine/model-000");
  await see("Stopped");
  await see("$0.0082");
  await picture("router-usage");

  // A subscription, as far as it goes without one.
  await press("Connections");
  await see("120 models");
  await press("Add");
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
  await press("Open mine", "a");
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
  await choose("Workspace", mine, "Workspace");
  await until("the same page there", `location.pathname !== ${JSON.stringify(family)} && location.pathname.endsWith("/tworouter")`);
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
  await press("Sign out");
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
  await press("Menu");
  await picture("phone-menu");
  await press("Connections", "aside button");
  await see("No connections yet");
  await until("the menu closing", `!!document.querySelector("aside[inert]")`);
  await press("Add");
  // The browser sends no keys to a page that is shown as on a phone.
  await until("the field", `${find} !!named("[role=combobox]", "Choose a provider")`);
  await run(`(() => { ${find} named("[role=combobox]", "Choose a provider").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" })); })()`);
  await until("the list", `!!document.querySelector("[role=option]")`);
  await run(`[...document.querySelectorAll("[role=option]")].find((o) => o.textContent.trim() === "OpenAI").click()`);
  await until("OpenAI being chosen", `${find} !!named("[role=combobox]", "OpenAI")`);
  await picture("phone-router-add");
  await press("Cancel");
  await press("Menu");
  await press("Users", "aside button");
  await see("Everybody with an account");
  await until("the menu closing", `!!document.querySelector("aside[inert]")`);
  if (problems.length) throw new Error(problems.join("\n"));
  end(0);
} catch (e) {
  console.error(e, problems);
  end(1);
}
