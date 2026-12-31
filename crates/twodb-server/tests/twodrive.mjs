// Live TwoDrive screens: no mock host and no direct plugin calls for UI actions.
import { browser } from "./browser.mjs";

const { URL_START, SETUP, UPLOAD } = process.env;
await browser(async ({ find, run, until, see, gone, press, type, key, open, at, picture, cdp, rpc, size, another }) => {
  await open("/");
  await at("/sign-in");
  await see("Set up this server");
  await type("Your name", "TwoDrive QA");
  await type("Setup code", SETUP);
  await press("Create account with a passkey");
  await until("the home", `location.pathname === "/" && document.body.innerText.includes("Everything in this workspace.")`);
  const workspace = await run(`(async () => {
    const reply = await (await fetch("/api/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "kernel.account", params: {} }) })).json();
    return reply.result.workspaces.find((w) => w.is_default).id;
  })()`);
  if (!workspace) throw new Error("No default workspace");

  await open("/twodrive?workspace=" + workspace);
  await until("My Files", `location.pathname.startsWith("/twodrive/d/")`);
  await see("A fresh folder");
  await see("Activity");
  await see("No background work is running.");
  await press("New folder");
  await type("Folder name", "Client documents");
  await press("Create folder");
  await see("Client documents");
  await until("the row is real", `document.querySelectorAll("[data-node-id]").length === 1`);
  await run(`document.querySelector("[data-node-id]").click()`);
  await see("Kind");
  await see("Access");
  await press("Close details");
  await run(`document.querySelector("[data-node-id]").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))`);
  await until("the folder address", `location.pathname.startsWith("/twodrive/f/")`);
  const folderId = await run("location.pathname.split('/').pop()");

  await press("Upload files");
  const files = await cdp("DOM.querySelectorAll", { nodeId: (await cdp("DOM.getDocument", { depth: 0 })).root.nodeId, selector: "input[type=file]:not([webkitdirectory])" });
  if (files.nodeIds.length !== 1) throw new Error("The production upload input is missing");
  await cdp("DOM.setFileInputFiles", { nodeId: files.nodeIds[0], files: [UPLOAD + "/Project notes.txt"] });
  await see("Upload 1 file?");
  await press("Start upload");
  await see("Project notes.txt");
  await until("the verified upload", `document.body.innerText.includes("Up to date")`);
  await run(`document.querySelector("[data-node-id]").click()`);
  await see("Project notes.txt");
  await see("text/plain");
  await press("Close details");
  await run(`document.querySelector("[data-node-id]").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))`);
  await until("the desktop file preview opens", `document.querySelector("[role=dialog] pre")?.textContent?.includes("TwoDrive browser QA")`);
  await press("Close preview");
  await picture("drive-folder");

  // Use the actual grid and selection controls, not direct RPC mutations.
  await press("Grid view");
  await until("the grid", `!!document.querySelector("[data-node-id][role=listitem]")`);
  await press("Select Project notes.txt", "[role=checkbox]");
  await until("the floating selection toolbar", `document.body.innerText.includes("1 selected")`);
  await press("Clear");
  await press("List view");
  await run(`document.querySelector("[data-node-id]").click()`);
  await press("Manage access and links");
  await press("Public links", "[role=tab]");
  await see("Create read-only link");
  await press("Create read-only link");
  await see("Copy this link now");
  const publicUrl = await run(`(() => { ${find} return where().querySelector("pre[aria-label='New public link']")?.textContent?.trim() ?? ""; })()`);
  await press("Done");
  await press("Close details");
  if (!publicUrl.startsWith(URL_START + "/twodrive/public/") || !publicUrl.includes("#")) throw new Error("A live public link was not made");

  // A genuinely anonymous browser profile, with no hub cookie, exchanges the fragment secret.
  const guest = await another();
  await guest.cdp("Page.addScriptToEvaluateOnNewDocument", { source: `window.publicChecks = []; const original = window.fetch; window.fetch = async (...args) => { const response = await original(...args); const url = new URL(args[0], location.href); const body = await response.clone().text(); window.publicChecks.push({ path: url.pathname, hasWorkspace: new URLSearchParams(url.search).has("workspace"), status: response.status, body }); return response; };` });
  await guest.open(publicUrl.slice(URL_START.length));
  if (!(await guest.run("document.body.innerText.includes('Project notes.txt')"))) throw new Error(JSON.stringify(await guest.run("window.publicChecks")));
  await guest.see("Project notes.txt");
  if ((await guest.run("location.search")).includes("token")) throw new Error("The public secret reached the query string");
  await guest.picture("drive-public");
  if ((await guest.run(`fetch("/api/b/twodrive/file/01HXXXXXXXXXXXXXXXXXXXXXXX").then((r) => r.status)`)) !== 401) throw new Error("An anonymous fixed file route was exposed");
  if ((await guest.run(`fetch("/api/b/example/count").then((r) => r.status)`)) === 200) throw new Error("An anonymous arbitrary plugin route was exposed");
  // SPA routes replace the address without a document load.
  await run(`location.href = ${JSON.stringify(URL_START)} + "/twodrive/f/" + ${JSON.stringify(folderId)} + "?workspace=" + ${JSON.stringify(workspace)}`);
  await until("the signed-in drive", `location.pathname.startsWith("/twodrive/f/") && document.body.innerText.includes("Project notes.txt") && !!document.querySelector("[data-node-id]")`);

  await press("Search all drives");
  await run(`(() => { const field = document.querySelector("#drive-search"); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(field, "Project"); field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: "Project" })); })()`);
  await until("the search text", `document.querySelector("#drive-search").value === "Project"`);
  await press("Search", "form[role=search] button");
  await until("the search address", `location.pathname === "/twodrive/search" && new URLSearchParams(location.search).get("q") === "Project"`);
  await see("Project notes.txt");
  await press("Starred");
  await see("No starred items");
  await press("TwoDrive", "[aria-label=\"Where you are\"] a");
  await until("My Files", `location.pathname.startsWith("/twodrive/d/") && !!document.querySelector("[data-node-id]")`);
  await run(`document.querySelector("[data-node-id]").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))`);
  await until("the folder again", `location.pathname.startsWith("/twodrive/f/")`);
  await run(`document.querySelector("[data-node-id] .td-star").click()`);
  await press("Starred");
  await see("Project notes.txt");
  await press("Storage use", "aside button");
  await see("Managed storage");
  await see("Unlimited");
  if (await run("document.body.innerText.includes(\"100% used\")")) throw new Error("Unlimited storage invents a quota");
  await press("Manage mounts");
  await see("Mounts");
  await see("No mounts registered");
  await press("Trash", "aside button");
  await see("Trash is empty");
  await picture("drive-desktop");

  await size(390, 844);
  await open("/twodrive?workspace=" + workspace);
  await see("Client documents");
  await until("the phone navigation", `document.querySelector("[aria-label='Main places']") !== null`);
  await press("Shared", "nav a, nav button");
  await see("Shared with me");
  await press("Search", "nav a, nav button");
  await see("Search across your workspace");
  await press("Files", "nav a, nav button");
  await see("Client documents");
  // One tap opens a folder on a small screen; its menu exposes the same live details as Info.
  await run(`document.querySelector("[data-node-id] .td-node-open").click()`);
  await until("the folder opens with one tap", `location.pathname.startsWith("/twodrive/f/") && document.body.innerText.includes("Project notes.txt")`);
  await press("Actions for Project notes.txt");
  await see("Info");
  await press("Info", "[role=menuitem]");
  await see("text/plain");
  await press("Close details");
  await run(`document.querySelector("[data-node-id] .td-node-open").click()`);
  await until("the file preview opens with one tap", `document.querySelector("[role=dialog] pre")?.textContent?.includes("TwoDrive browser QA")`);
  await press("Close preview");
  await press("TwoDrive", "[aria-label=\"Where you are\"] a");
  await until("My Files again", `location.pathname.startsWith("/twodrive/d/") && !!document.querySelector("[data-node-id]")`);
  await press("Actions for Client documents");
  await press("Info", "[role=menuitem]");
  await see("Access");
  await press("Close details");
  await press("Create or upload");
  await press("New shared drive", "[role=menuitem]");
  await type("Drive name", "Design team");
  await press("Create shared drive");
  await see("Design team");
  if (await run("document.documentElement.scrollWidth > innerWidth")) throw new Error("TwoDrive is too wide on Android-sized screens");
  await run(`location.href = ${JSON.stringify(URL_START)} + "/twodrive/f/" + ${JSON.stringify(folderId)} + "?workspace=" + ${JSON.stringify(workspace)}`);
  await until("the uploaded file on the final phone screen", `location.pathname.startsWith("/twodrive/f/") && !!document.querySelector("[data-node-id]")`);
  await press("Grid view");
  await until("the phone grid", `!!document.querySelector("[data-node-id] .td-card-open")`);
  await press("Actions for Project notes.txt");
  await press("Info", "[role=menuitem]");
  await see("Access");
  await press("Close details");
  await run(`document.querySelector("[data-node-id] .td-card-open").click()`);
  await until("the file preview in the final phone screen", `document.querySelector("[role=dialog] pre")?.textContent?.includes("TwoDrive browser QA")`);
  await picture("drive-phone");
  await press("Close preview");

  // The hub session remains signed in; all data came from real TwoDrive calls.
  const started = await run(`fetch("/api/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "twodrive.start", params: {}, scope: { workspace: ${JSON.stringify(workspace)} } }) }).then((r) => r.json())`);
  if (started.error || !started.result.drives.some((drive) => drive.name === "Design team")) throw new Error("The authenticated TwoDrive workspace was not kept");
  await gone("Loading");
});
