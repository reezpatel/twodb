// Drives a real browser through the page. Started by browser.rs with the addresses it needs.
import { spawn } from "node:child_process";

const { CHROMIUM, URL_START, SETUP, FOLDER } = process.env;
const chrome = spawn(CHROMIUM, ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", "--user-data-dir=" + FOLDER, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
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
  const see = (text) => until(`"${text}"`, `document.body.innerText.includes(${JSON.stringify(text)}) && !document.querySelector("button:disabled")`);
  const press = async (text) => {
    await until(`a button "${text}"`, `[...document.querySelectorAll("button")].some((b) => b.textContent === ${JSON.stringify(text)} && !b.disabled)`);
    await run(`[...document.querySelectorAll("button")].find((b) => b.textContent === ${JSON.stringify(text)}).click()`);
  };
  const type = (label, text) => run(`[...document.querySelectorAll("label")].find((l) => l.textContent.startsWith(${JSON.stringify(label)})).querySelector("input").value = ${JSON.stringify(text)}`);
  const open = (url) => cdp("Page.navigate", { url });

  await cdp("Runtime.enable");
  await cdp("Log.enable");
  await cdp("Page.enable");
  await cdp("WebAuthn.enable");
  const options = { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true };
  await cdp("WebAuthn.addVirtualAuthenticator", { options });

  await open(URL_START);
  await see("Set up this server");
  await type("Your name", "Root <b>x</b>");
  await type("Setup code", "wrong");
  await press("Create account with a passkey");
  await see("This is not the setup code.");
  await type("Setup code", SETUP);
  await press("Create account with a passkey");
  await see("Hello, Root <b>x</b>"); // not read as HTML
  await press("Add a passkey on this device");
  await see("This device has a passkey for you already.");
  await run(`document.querySelector("details").open = true`);
  await press("New recovery codes");
  await see("Keep these somewhere safe");
  const code = await run(`document.querySelector("pre").textContent.split("\\n")[0]`);

  await open(URL_START);
  await see("Sign in to TwoDB");
  await press("Use a passkey");
  await see("Which workspaces should “Phone” have?");
  await press("Add Fake"); // leaves the page and returns
  await see("Hello, Root");
  await until("the provider being added", `!document.body.textContent.includes("Add Fake")`);

  await open(URL_START);
  await press("Continue with Fake");
  await see("Hello, Root");

  await open(URL_START);
  await see("Sign in to TwoDB");
  await type("Recovery code", code);
  await press("Use the recovery code");
  await see("Hello, Root");
  await press("Continue");
  await see("You can close this page.");

  await open(URL_START.replace("sign-in?", "sign-in?x=1&") + "#invite=wrong");
  await see("This invite does not exist");
  if (await run("location.href.includes('invite')")) throw new Error("the invite is still in the address");
  if (problems.length) throw new Error(problems.join("\n"));
  end(0);
} catch (e) {
  console.error(e, problems);
  end(1);
}
