// Calls between two browsers over a real LiveKit, with a camera and a microphone that the browser makes up. Started by cord.rs.
import { browser } from "./browser.mjs";
import { LIKE_A_COMPUTER, two } from "./cord_tools.mjs";

await browser(async (b) => {
  const { asha, ben, users } = await two(b);
  const { js, same, wait } = asha;
  if (!process.env.CALLS) return console.error("skipped: LIVEKIT is not set");
  await asha.call("cord.chat.direct", { user: users.ben });
  for (const w of [asha, ben]) await w.until("the chat", `${w.row(w === asha ? "Ben Okri" : "Asha Rao")}`);
  await asha.openChat("Ben Okri");
  await asha.write("I call you");
  const call = `document.querySelector("[data-slot=call-window]")`;
  const status = (w) => w.run(`${call}?.querySelector("[role=timer]")?.textContent`);
  const talks = (w) => w.until("the clock of the call", `/^\\d+:\\d\\d$/.test(${call}?.querySelector("[role=timer]")?.textContent)`);
  const moves = (w, name) => w.until(`the picture ${name}`, `(() => { const v = document.querySelector('[data-slot=call-window] video[aria-label=${js(name)}]'); return v && v.videoWidth > 0 && v.currentTime > 0; })()`);
  const over = async () => { for (const w of [asha, ben]) await w.until("the window closing", `!${call}`); };

  // A video call: rings here, waits there, and both see each other.
  await asha.press("Video call");
  await asha.until("ringing", `${call}?.querySelector("[role=timer]").textContent === "Ringing…"`);
  await moves(asha, "Your picture");
  await ben.until("the card", `!!byName("button", "Answer with the camera")`);
  await ben.see("Video call");
  await ben.press("Answer with the camera");
  await talks(asha);
  await talks(ben);
  await moves(asha, "Picture of Ben Okri");
  await moves(ben, "Picture of Asha Rao");
  await ben.until("their sound is played", `[...document.querySelectorAll("body > audio")].some((a) => !a.paused && a.srcObject?.getAudioTracks().length)`);

  // Microphone and camera off: the other one is told, and the picture goes.
  await ben.press("Mute yourself");
  await asha.see("Ben is muted");
  await ben.press("Unmute yourself");
  await asha.gone("Ben is muted");
  await ben.press("Turn the camera off");
  await asha.until("no picture of Ben", `!document.querySelector('[data-slot=call-window] video[aria-label="Picture of Ben Okri"]')`);
  await ben.press("Turn the camera on");
  await moves(asha, "Picture of Ben Okri");
  // Devices can be chosen.
  await asha.press("Choose the devices");
  await asha.until("the devices", `document.querySelectorAll("[role=menuitemradio]").length > 1`);
  await asha.keys("Escape");
  await asha.until("the menu closing", `!document.querySelector("[role=menu]")`);

  // The small window lets one write meanwhile. A second call is not possible.
  await asha.press("Small window");
  await asha.until("the small window", `${call}.dataset.size === "small"`);
  await asha.write("Look at this meanwhile");
  await ben.press("Small window");
  await ben.openChat("Asha Rao");
  await ben.sees("Look at this meanwhile");
  await asha.press("Large window");

  // The network breaks: both are told, and it goes on once it is back.
  await b.control("livekit/STOP");
  // It takes a while until silence counts as broken.
  for (let i = 0; i < 60 && !(await asha.run(`document.body.innerText.includes("Connecting again…")`)); i++) await wait(500);
  await asha.see("Connecting again…");
  await b.control("livekit/CONT");
  await talks(asha);
  await talks(ben);
  await moves(asha, "Picture of Ben Okri");
  // Ben ends it. Both windows close, and the chat says how long it was.
  await ben.press("End the call");
  await asha.see("The call is over");
  await over();
  await asha.until("a line in the chat", `document.querySelector("[data-pane=main]").innerText.match(/Video call, \\d+ seconds?/)`);
  same("no sound is left", await ben.run(`document.querySelectorAll("body > audio").length`), 0);
  same("a reload does not ask", await ben.run(`(() => { const e = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })()`), false);

  // Declined.
  await ben.press("Call");
  await asha.until("the card", `!!byName("button", "Decline")`);
  await asha.press("Decline");
  await ben.see("Declined");
  await over();
  await ben.until("a line", `document.querySelector("[data-pane=main]").innerText.includes("Voice call, declined")`);
  // Given up before it is answered: it stops ringing, and is a missed call.
  await ben.press("Call");
  await asha.has("Answer");
  await ben.press("End the call");
  await asha.hasNot("Answer");
  await asha.until("a missed call", `document.querySelector("[data-pane=main]").innerText.includes("Missed voice call")`);
  await over();
  await asha.goTo("Calls");
  await asha.press("Missed");
  await asha.until("one in the list", `document.querySelectorAll("[data-pane=main] [data-slot=open-row]").length === 1`);
  // From there, a voice call; answered after the page was loaded again, as it still rings.
  await asha.press("Call Ben Okri");
  await ben.has("Answer");
  await ben.run("window.old = true");
  await ben.cdp("Page.reload");
  await ben.until("the new page", "!window.old");
  await ben.has("Answer");
  await ben.press("Answer");
  await talks(ben);
  await talks(asha);
  // Ben closes the page. The browser asks him first, and Asha is told.
  same("nobody was asked so far", ben.asked, []);
  await ben.cdp("Page.navigate", { url: "about:blank" });
  same("he was asked", ben.asked, ["beforeunload"]);
  await asha.until("noticing it", `!${call} || /lost the connection|The call is over/.test(${call}.innerText)`);
  await asha.run(`byName("button", "End the call")?.click()`);
  await asha.until("the window closing", `!${call}`);
}, LIKE_A_COMPUTER);
