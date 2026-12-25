// The real code-server in the website of Decode: a file is opened, changed and saved, and its terminal works.
import { existsSync, readFileSync } from "node:fs";
import { browser } from "../../../twodb-server/tests/browser.mjs";

const { TOKEN, URL_START, PROJECT, PAGE } = process.env;
await browser(
  async ({ cdp, until, open, picture }) => {
    await cdp("Network.enable");
    await cdp("Network.setCookie", { name: "twodb-hub", value: TOKEN, url: URL_START, httpOnly: true, sameSite: "Strict" });
    await open(PAGE);
    // It is big, so on a busy machine it takes longer than one wait.
    const start = Date.now();
    await until("the frame", `!!document.querySelector("iframe")`);
    const loaded = `!document.querySelector("[aria-busy=true] iframe")`;
    await until("the editor", loaded).catch(() => until("the editor", loaded));
    console.log("loaded after", Date.now() - start, "ms");
    const { targetInfos } = await cdp("Target.getTargets");
    const t = targetInfos.find((t) => t.type === "iframe" && t.url.startsWith("http://127.0.0.1"));
    const { sessionId } = await cdp("Target.attachToTarget", { targetId: t.targetId, flatten: true });
    const inside = async (js) => (await cdp("Runtime.evaluate", { expression: js, returnByValue: true, awaitPromise: true }, sessionId)).result.value;
    const sees = async (what, js) => {
      for (let i = 0; i < 300; i++) {
        if (typeof js === "function" ? js() : await inside(js)) return;
        await new Promise((ok) => setTimeout(ok, 100));
      }
      throw new Error(`not seen: ${what}\n${await inside("document.body.innerText")}`);
    };
    const key = async (k, code, n, modifiers = 0) => {
      for (const type of ["rawKeyDown", "keyUp"]) await cdp("Input.dispatchKeyEvent", { type, key: k, code, windowsVirtualKeyCode: n, modifiers }, sessionId);
    };
    const name = `[...document.querySelectorAll(".explorer-viewlet .monaco-list-row")].find((r) => r.textContent.includes("hello.txt"))`;
    await sees("the file in the list", `!!(${name})`);
    const at = await inside(`(() => { const r = (${name}).getBoundingClientRect(); return { x: r.x + 60, y: r.y + r.height / 2 }; })()`);
    for (const type of ["mousePressed", "mouseReleased"]) await cdp("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 }, sessionId);
    await sees("its text", `document.querySelector(".view-lines")?.textContent.includes("written") `);
    await inside(`document.querySelector(".monaco-editor textarea, .monaco-editor .native-edit-context").focus()`);
    await cdp("Input.insertText", { text: "changed " }, sessionId);
    await key("s", "KeyS", 83, 2);
    await sees("the change on the disk", () => readFileSync(PROJECT + "/hello.txt", "utf8").startsWith("changed "));
    await key("`", "Backquote", 192, 2);
    // On a busy machine it does not always get the focus by itself.
    await sees("the terminal", `(() => { const t = document.querySelector(".xterm-helper-textarea"); t?.focus(); return !!t && document.activeElement === t; })()`);
    await cdp("Input.insertText", { text: "echo $TWODB_SECRET$((40+2)) > from-terminal" }, sessionId);
    await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" }, sessionId);
    await sees("what the terminal did", () => existsSync(PROJECT + "/from-terminal") && readFileSync(PROJECT + "/from-terminal", "utf8") === "42\n");
    const swr = await inside("navigator.serviceWorker.getRegistrations().then((r) => r.map((x) => x.scope).join())");
    console.log("service worker:", swr);
    await picture("code-server").catch((e) => console.log(e.message));
  },
  { width: 1280 },
);
