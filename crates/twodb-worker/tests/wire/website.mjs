// The website of Decode with a real server, a real worker and `decode-acp`. Only the model is made up.
import { browser } from "../../../twodb-server/tests/browser.mjs";

const { TOKEN, URL_START, PROJECT, WIDTH = "1280" } = process.env;
const phone = Number(WIDTH) < 600;

await browser(
  async ({ cdp, on, run, until, see, gone, press, type, key, open, picture }) => {
    await cdp("Network.enable");
    await cdp("Network.setCookie", { name: "twodb-hub", value: TOKEN, url: URL_START, httpOnly: true, sameSite: "Strict" });
    if (phone) await cdp("Emulation.setDeviceMetricsOverride", { width: Number(WIDTH), height: 800, deviceScaleFactor: 1, mobile: true });
    const p = (name) => `web-${phone ? "phone" : "wide"}-${name}`;
    const write = async (text) => {
      await until("the composer", `!!document.querySelector("[data-slot=composer] textarea:not([disabled])")`);
      await run(`document.querySelector("[data-slot=composer] textarea").focus()`);
      await cdp("Input.insertText", { text });
    };
    // The old address opens it in the hub.
    await open("/decode");
    await until("the hub", `/^\\/w\\/[^/]+\\/decode$/.test(location.pathname)`);
    const base = await run("location.pathname");
    await press("Choose a folder on Divine");
    await type("Folder", PROJECT);
    await picture(p("folder"));
    await key("Enter");
    await press("Use project");
    await until("the folder", `!document.querySelector("[role=dialog]") && document.querySelector("[role=combobox][aria-label=Folder]")?.textContent.includes("project")`);
    await write("say Hello from the worker");
    await press("Start");
    await until("the new session", `location.pathname.startsWith(${JSON.stringify(base + "/s/")})`);
    await see("Hello from the worker");
    await until("the end of the turn", `!document.querySelector('[aria-label="Stop"]')`);
    // A command, really on that machine.
    await write("run echo $((40 + 2)) > made.txt; cat made.txt");
    await press("Send");
    await until("its output", `document.body.innerText.includes("42")`);
    await picture(p("chat"));
    // The prompt that the workspace shares.
    await write("/gre");
    await see("Greets somebody");
    await run(`document.querySelector("[data-slot=composer] textarea").value`);
    await cdp("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await write("Asha");
    await press("Send");
    await see("Good day Asha");
    // The page comes back to the same place, also from the old address.
    const at = await run("location.pathname");
    await open("/decode" + at.slice(base.length));
    await until("the hub", `location.pathname === ${JSON.stringify(at)}`);
    await see("Good day Asha");
    await see("Hello from the worker");
    // What changed in the folder, from git, and a terminal.
    if (phone) await press("Show the tools");
    await see("does not tell its quota");
    await press("Changes", "[role=tab]");
    await see("made.txt");
    await picture(p("changes"));
    await open(at + "/runs");
    await press("New terminal");
    await until("the terminal", `document.activeElement.classList.contains("xterm-helper-textarea")`);
    await cdp("Input.insertText", { text: "echo $((50 + 6))" });
    await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
    await until("the output of the terminal", `document.querySelector(".xterm-rows").textContent.includes("56")`);
    await picture(p("terminal"));
    // The editor is a page of another origin, which gets no cookie of this one, also with a WebSocket.
    await open(at + "/editor");
    await until("the editor", `!!document.querySelector("iframe") && !document.querySelector("[aria-busy=true] iframe")`);
    const inside = async (js) => {
      const { targetInfos } = await cdp("Target.getTargets");
      const t = targetInfos.find((t) => t.type === "iframe" && t.url.startsWith("http://127.0.0.1"));
      if (!t) return "";
      const { sessionId } = await cdp("Target.attachToTarget", { targetId: t.targetId, flatten: true });
      return (await cdp("Runtime.evaluate", { expression: js, returnByValue: true }, sessionId)).result.value;
    };
    let text = "";
    for (let i = 0; i < 100 && !text.includes("over a socket"); i++) {
      text = await inside("document.body.innerText + ' ' + (() => { try { return parent.document.title } catch { return 'stranger' } })()");
      await new Promise((ok) => setTimeout(ok, 100));
    }
    if (!/cookies: folder:\S*project/.test(text) || !text.includes("over a socket") || !text.endsWith("stranger")) throw new Error("the editor: " + text);
    await picture(p("editor"));
    // Shared settings, saved on the server.
    await open(base + "/settings/instructions");
    await until("the instructions", `!!document.querySelector("textarea")`);
    await picture(p("instructions"));
    await open(base + "/settings/workers");
    await see("Divine");
    await picture(p("workers"));
    // Notifications while Decode is closed. The service of the browser cannot be reached here, so its part is made up.
    const pretend = `(() => { const real = window.fetch; window.asked = []; let has = null;
      window.fetch = (u, o) => { if (o?.body?.includes?.('"kernel.push.')) asked.push(JSON.parse(o.body)); return real(u, o); };
      Notification.requestPermission = async () => "granted";
      const made = { endpoint: "https://push.example.com/1", toJSON: () => ({ keys: { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" } }), unsubscribe: async () => ((has = null), true) };
      PushManager.prototype.getSubscription = async () => has;
      PushManager.prototype.subscribe = async () => (has = made); })()`;
    await cdp("Browser.grantPermissions", { permissions: ["notifications"], origin: URL_START });
    const { identifier } = await cdp("Page.addScriptToEvaluateOnNewDocument", { source: pretend });
    await open(base + "/settings/you");
    const on_ = `[...document.querySelectorAll("[role=switch]")].find((s) => s.id === "notifications")?.getAttribute("aria-checked")`;
    await until("the switch", `${on_} === "false"`);
    await picture(p("notifications"));
    await run(`document.getElementById("notifications").click()`);
    await until("it is on", `${on_} === "true"`);
    if (!(await run(`asked.some((r) => r.method === "kernel.push.add" && r.params.plugin === "decode" && r.params.address === "https://push.example.com/1")`))) throw new Error("the server was not told");
    await run(`document.getElementById("notifications").click()`);
    await until("it is off", `${on_} === "false" && asked.at(-1).method === "kernel.push.remove"`);
    await cdp("Page.removeScriptToEvaluateOnNewDocument", { identifier });
    // The real service worker shows what the server sends, and a click opens the session.
    await open(base + "/settings/you");
    await see("Away mode");
    await until("the service worker", `navigator.serviceWorker.getRegistration("/decode/").then((r) => r?.active?.state === "activated")`);
    const [worker, session] = at.split("/").slice(-2);
    const registration = await new Promise((ok) => {
      on("ServiceWorker.workerRegistrationUpdated", ({ registrations: [r] }) => r && ok(r.registrationId));
      void cdp("ServiceWorker.enable");
    });
    const shown = `navigator.serviceWorker.getRegistration("/decode/").then((r) => r.getNotifications()).then((all) => JSON.stringify(all.map((n) => [n.title, n.body, n.data?.session])))`;
    const push = (data) => cdp("ServiceWorker.deliverPushMessage", { origin: URL_START, registrationId: registration, data });
    await push(JSON.stringify({ title: "Fix it", body: "Is done", workspace: null, worker, session }));
    await until("the notification", `${shown}.then((t) => t === ${JSON.stringify(JSON.stringify([["Fix it", "Is done", session]]))})`);
    // What a click tells an open page.
    await run(`navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { open: "https://evil.example" } }))`);
    await run(`navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { open: "/s/${worker}/${session}" } }))`);
    await until("the session", `location.pathname === ${JSON.stringify(at)}`);
    await see("Good day Asha");
    void gone;
  },
  { width: Number(WIDTH), strict: true },
);
