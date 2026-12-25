// The pages of Dispatch in the hub, with a real server and a real worker.
import { browser } from "../../../twodb-server/tests/browser.mjs";

const { TOKEN, URL_START, PROJECT, WORKSPACE, WIDTH = "1280" } = process.env;
const phone = Number(WIDTH) < 600;

await browser(
  async ({ cdp, run, until, see, gone, press, type, open, picture }) => {
    await cdp("Network.enable");
    await cdp("Network.setCookie", { name: "twodb-hub", value: TOKEN, url: URL_START, httpOnly: true, sameSite: "Strict" });
    if (phone) await cdp("Emulation.setDeviceMetricsOverride", { width: Number(WIDTH), height: 800, deviceScaleFactor: 1, mobile: true });
    const p = (name) => `jobs-${phone ? "phone" : "wide"}-${name}`;
    const start = async (command) => {
      await open(`/w/${WORKSPACE}/dispatch`);
      await press("Run a command");
      await type("Command", command);
      await type("Folder", PROJECT);
    };
    const output = (text) => until(`"${text}" in the output`, `document.querySelector(".xterm-rows")?.innerText.includes(${JSON.stringify(text)})`);
    await open(`/w/${WORKSPACE}/dispatch`);
    await see("memory"); // the load has come
    await until("online", `!!document.querySelector('[aria-label="Online"]')`);
    await start("echo made in $(basename $PWD); read a; echo got $a; sleep 300");
    await picture(p("new"));
    await press("Run");
    await output("made in project");
    await type("Input", "green");
    await press("Send");
    await output("got green");
    await picture(p("job"));
    await press("Stop");
    await see("Stopped");
    await gone("For a command that asks");
    await start("exit 4");
    await press("Run");
    // The list may show the one of the run before.
    await until("the page of the job", `location.pathname.includes("/dispatch/jobs/")`);
    await see("Failed with 4");
    await open(`/w/${WORKSPACE}/dispatch`);
    await see("Failed with 4");
    await see("Stopped");
    await picture(p("list"));
    await press("exit 4");
    await until("the page of the job", `location.pathname.includes("/dispatch/jobs/")`);
    await see("Failed with 4");
    // Loaded again, all of it is still there.
    const first = await run(`fetch("/api/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "dispatch.job.list", params: {}, scope: { workspace: ${JSON.stringify(WORKSPACE)} } }) }).then((r) => r.json()).then((r) => r.result.find((j) => j.command.startsWith("echo made")).id)`);
    await open(`/w/${WORKSPACE}/dispatch/jobs/${first}`);
    await output("made in project");
    await output("got green");
  },
  { width: Number(WIDTH) },
);
