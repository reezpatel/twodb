// Drives a real browser through the hub. Started by hub.rs with the addresses it needs.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const { CHROMIUM, URL_START, CONTROL, CHALLENGE, SETUP, FOLDER, PICTURES } = process.env;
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
      const box = [...document.querySelectorAll("[role=dialog]")].filter((d) => d.dataset.state !== "closed").pop() ?? document.querySelector("[data-mode=overlay]:not([inert])") ?? document.body;
      const all = [...box.querySelectorAll("button, input, a, [role=switch]")].filter((e) => e.checkVisibility() && !e.closest("[inert]"));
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
  const home = await run("location.pathname");

  // Spaces.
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
  const key = (await copied()).trim();
  await picture("key");
  await press("Close", "button:not([data-slot=dialog-close-x])");
  if ((await rpc(key, "kernel.me")).result.name !== "Root <b>x</b>") throw new Error("the key does not work");
  await press("Revoke");
  await press("Revoke");
  await see("No keys yet");
  if ((await rpc(key, "kernel.me")).error.data.code !== "key.revoked") throw new Error("the key still works");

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

  // The account.
  await press("Root <b>x</b>", "nav button, aside button");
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
  await press("New workspace");
  await type("Name", "Family");
  await press("Create");
  await until("the new workspace", `location.pathname.startsWith("/w/") && location.pathname !== ${JSON.stringify(home)} && document.body.innerText.includes("Family")`);

  // An invite, and somebody else in the same browser.
  await press("Members");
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
  await press("Sign out");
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
  await until("being sent away", `location.pathname.startsWith("/w/")`);
  await press("Sign out");
  await see("Sign in to TwoDB");

  // The recovery code, and back to where it began.
  await open("/sign-in?back=/account");
  await press("Lost your passkey?");
  await type("Recovery code", code);
  await press("Use the recovery code");
  await at("/account");
  await see("7 left");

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
  await press("Menu");
  await picture("phone-menu");
  await press("Users", "aside button");
  await see("Everybody with an account");
  await until("the menu closing", `!!document.querySelector("aside[inert]")`);
  if (problems.length) throw new Error(problems.join("\n"));
  end(0);
} catch (e) {
  console.error(e, problems);
  end(1);
}
