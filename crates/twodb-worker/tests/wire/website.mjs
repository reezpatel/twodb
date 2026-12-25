// The website of Decode with a real server, a real worker and `decode-acp`. Only the model is made up.
import { browser } from "../../../twodb-server/tests/browser.mjs";

const { TOKEN, URL_START, PROJECT, WIDTH = "1280" } = process.env;
const phone = Number(WIDTH) < 600;

await browser(
  async ({ cdp, run, until, see, gone, press, type, open, picture }) => {
    await cdp("Network.enable");
    await cdp("Network.setCookie", { name: "twodb-hub", value: TOKEN, url: URL_START, httpOnly: true, sameSite: "Strict" });
    if (phone) await cdp("Emulation.setDeviceMetricsOverride", { width: Number(WIDTH), height: 800, deviceScaleFactor: 1, mobile: true });
    const p = (name) => `web-${phone ? "phone" : "wide"}-${name}`;
    const write = async (text) => {
      await until("the composer", `!!document.querySelector("[data-slot=composer] textarea:not([disabled])")`);
      await run(`document.querySelector("[data-slot=composer] textarea").focus()`);
      await cdp("Input.insertText", { text });
    };
    await open("/decode");
    await see("New session");
    await press("Another folder");
    await type("Folder", PROJECT);
    await picture(p("folder"));
    await press("Use this folder");
    await until("the folder", `!document.querySelector("[role=dialog]") && document.body.innerText.includes("project")`);
    await press("Start");
    await until("the new session", `location.pathname.startsWith("/decode/s/")`);
    await write("say Hello from the worker");
    await press("Send");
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
    // The page comes back to the same place.
    const at = await run("location.pathname");
    await open(at);
    await see("Good day Asha");
    await see("Hello from the worker");
    // What changed in the folder, from git, and a terminal.
    if (phone) await press("More");
    await press("Changes");
    await see("made.txt");
    await picture(p("changes"));
    await open(at + "/runs");
    await press("Terminal");
    await until("the terminal", `document.activeElement.classList.contains("xterm-helper-textarea")`);
    await cdp("Input.insertText", { text: "echo $((50 + 6))" });
    await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
    await until("the output of the terminal", `document.querySelector(".xterm-rows").textContent.includes("56")`);
    await picture(p("terminal"));
    // Shared settings, saved on the server.
    await open("/decode/settings/instructions");
    await until("the instructions", `!!document.querySelector("textarea")`);
    await picture(p("instructions"));
    await open("/decode/settings/workers");
    await see("Divine");
    await picture(p("workers"));
    void gone;
  },
  { width: Number(WIDTH), strict: true },
);
