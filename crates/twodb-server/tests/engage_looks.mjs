// All screens of Engage: wide and as small as a phone, light and dark, with very long names, failing, loading and
// empty. `picture` measures each: nothing cut off, outside, on top of something else or hard to read, and everything
// has a name for screen readers. Then the keyboard. Started by engage_looks.rs.
import { browser } from "./browser.mjs";
import { tools } from "./engage_tools.mjs";

await browser(
  async (b) => {
    const t = tools(b);
    const { find, run, until, see, press, type, open, at, picture, control, size, dark, js, wait, same, keys, row, listed, openMail, field, write } = t;
    const day = (n = 0) => new Date(Date.now() + 5.5 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
    const event = (title) => `[...document.querySelectorAll("main button")].filter((b) => b.textContent.includes(${js(title)}) || (b.getAttribute("aria-label") ?? "").includes(${js(title)}))`;
    // Not counting that more is loading below a long list.
    const there = `document.querySelector("main").innerText.trim().length > 3 && ![...document.querySelectorAll("main p")].some((p) => p.textContent === "Loading…" && !p.closest("[data-slot=virtual-list]"))`;
    await t.signUp();
    await open("/engage/settings/rules");
    await press("New rule");
    await type("Name", "Shop");
    await field("Text 1", "shop.example");
    await press("Create");
    await see("sender has “shop.example”");

    // With the keyboard only: each thing that is reached can be seen, shows that it is chosen, and leads on.
    const walk = async (path) => {
      await open(path);
      await until("the screen", there);
      await wait(200);
      if (await run(`innerWidth < 1024 && !!document.querySelector("aside [data-slot=business-sidebar-content]")`)) {
        await press("Show menu");
        await until("the menu opening", `document.querySelector("aside")?.dataset.mode === "overlay" && !!document.querySelector("aside button")?.checkVisibility()`);
        await wait(350);
      }
      const seen = [];
      for (let i = 0; i < 90; i++) {
        await keys("Tab");
        const now = await run(`(() => {
          const e = document.activeElement;
          if (!e || e === document.body) return null;
          e.dataset.walk ??= String(Math.random());
          const r = e.getBoundingClientRect(), s = getComputedStyle(e);
          const box = e.closest("[data-slot]")?.parentElement;
          const ring = [e, e.parentElement, box].some((x) => { if (!x) return false; const s = getComputedStyle(x); return (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) || /inset|0px 0px 0px [1-9]/.test(s.boxShadow); }) || e.tagName === "IFRAME" || (e.matches("input, textarea, [contenteditable]"));
          return { id: e.dataset.walk, name: (e.getAttribute("aria-label") ?? e.textContent.trim().slice(0, 40)) || e.tagName, ring, there: r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth && !e.closest("[inert]") && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) };
        })()`);
        if (!now) break;
        if (seen.some((x) => x.id === now.id)) break;
        seen.push(now);
      }
      const wrong = seen.filter((x) => !x.ring || !x.there).slice(0, 5);
      const problem = wrong.length ? `${path}: the keyboard reaches ${js(wrong)}` : seen.length < 8 ? `${path}: the keyboard reaches only ${js(seen.map((x) => x.name))}` : "";
      if (problem && !process.env.GO_ON) throw new Error(problem);
      if (problem) console.error("LOOKS " + problem);
    };
    for (const w of [1440, 390])
      for (const path of ["mail/inbox", "calendar/week", "calendar/month", "contacts", "sms", "search?q=a", "settings/accounts", "settings/rules", "settings/general"]) {
        await size(w);
        await walk("/engage/" + path);
      }
    await size(1440);
    await open("/engage/settings/general");
    await until("the settings", `document.querySelectorAll("main [role=combobox]").length >= 5`);
    same("every choice says what is chosen", await run(`[...document.querySelectorAll("main [role=combobox]")].filter((c) => !c.textContent.trim()).length`), 0);
    // A dialog keeps the keyboard inside, and gives it back to the button that opened it.
    await open("/engage/settings/rules");
    await until("the button", `${find} !!named("button", "New rule")`);
    await run(`(() => { ${find} const b = named("button", "New rule"); b.focus(); })()`);
    await keys("Enter");
    await until("the dialog", `!!document.querySelector("[role=dialog]")?.contains(document.activeElement)`);
    for (let i = 0; i < 25; i++) {
      await keys("Tab");
      same("still in the dialog", await run(`document.querySelector("[role=dialog]").contains(document.activeElement)`), true);
    }
    await keys("Escape");
    await until("the button having it again", `document.activeElement.textContent.trim() === "New rule"`);

    // All screens again: as they are, with very long names, failing, loading and empty; wide and on a phone.
    const screens = [
      ["mail/inbox", "mail"], ["mail/drafts", "drafts"], ["calendar/day", "day"], ["calendar/week", "week"], ["calendar/month", "month"], ["calendar/list", "list"], ["contacts", "contacts"], ["sms", "sms"], ["sms/new", "sms-new"], ["search?q=a", "search"],
      ["settings/accounts", "accounts"], ["settings/labels", "labels"], ["settings/rules", "rules"], ["settings/notifications", "notifications"], ["settings/general", "general"], ["settings/server", "server"],
    ];
    const visit = async (kind, w) => {
      await size(w);
      for (const [path, name] of screens) {
        await open("/engage/" + path);
        await until(name + " being there", there);
        await picture(`${kind}-${w}-${name}`);
      }
      // One entry of each list, and what lies over the page.
      const one = async (path, name, more) => {
        await open("/engage/" + path);
        const item = name === "messages" ? "[data-slot=chat-row] a" : "[data-slot=inbox-row] button";
        await until("a line", `!!document.querySelector(${js(item)})`);
        await run(`document.querySelector(${js(item)}).click()`);
        await until("it being open", `!/Choose/.test(document.querySelector("main").innerText) && location.pathname.split("/").length > ${path.split("/").length + 1}`);
        await wait(300);
        await picture(`${kind}-${w}-${name}`);
        await more?.();
      };
      await one("mail/inbox", "conversation");
      await one("contacts", "contact", async () => {
        await press("Edit");
        await wait(200);
        await picture(`${kind}-${w}-edit-contact`);
      });
      await one("sms", "messages");
      await open("/engage/mail/inbox?write=");
      await wait(300);
      if (w < 500) {
        await press("Show menu");
        await wait(400);
        await picture(`${kind}-${w}-menu`);
        await press("Hide menu");
      }
      await write();
      await until("the editor", `!!document.querySelector("[data-slot=work-panel] [contenteditable=true]")`);
      await wait(300);
      await picture(`${kind}-${w}-write`);
      await press("Delete the draft");
      await open(`/engage/calendar/day/${day(1)}`);
      await until("an event", `${event("Kick-off")}.length > 0`);
      await run(`${event("Kick-off")}[0].click()`);
      await wait(400);
      await picture(`${kind}-${w}-event`);
      await press("Edit");
      await wait(400);
      await picture(`${kind}-${w}-edit-event`);
    };
    await visit("normal", 390);
    await dark(true);
    await visit("dark", 1440);
    await visit("dark", 390);
    await dark(false);
    await size(390);
    // On a phone, a conversation covers the list, and the way back leads to it.
    await open("/engage/mail/inbox");
    await openMail("Garden plan");
    same("the list is covered", await run(`${row("Offers")}?.checkVisibility() ?? false`), false);
    await press("Back to the list");
    await until("the list", `${row("Garden plan")}?.checkVisibility()`);
    await control("long-names");
    await visit("long", 1440);
    await visit("long", 390);

    // Failing: each screen says so and can try again.
    for (const w of [1440, 390]) {
      await size(w);
      await open("/engage/mail/inbox");
      await until("a line", `!!document.querySelector("[data-slot=inbox-row]")`);
      await control("fail-all");
      const menu = async (text) => {
        if (w < 500) { if (await run(`(() => { const p = document.querySelector("aside[data-mode=overlay]"); const r = p?.getBoundingClientRect(); return !p || p.inert || r.width === 0 || r.right <= 0 || r.left >= innerWidth; })()`)) await press("Show menu"); await until("the menu being open", `document.querySelector("aside[data-mode=overlay]:not([inert])")?.getBoundingClientRect().left >= 0`); }
        await press(text, "aside:not([inert]) button");
      };
      for (const text of ["Calendar", "Contacts", "Messages", "Settings"]) {
        await menu(text);
        if (text === "Settings") await menu("Rules");
        await see("The server has a problem right now.");
        await until("a way to try again", `${find} !!named("button", "Try again")`);
        await wait(300);
        await picture(`failing-${w}-${text.toLowerCase()}`);
      }
      await open("/engage/mail/inbox").catch(() => {});
      await see("The server has a problem right now.");
      await picture(`failing-${w}-start`);
      await control("works");
      await press("Try again");
      await until("it working again", `!!document.querySelector("[data-slot=inbox-row]")`);
    }

    // Loading: the server does not answer. The menu stays, and the page says it.
    for (const w of [1440, 390]) {
      await size(w);
      for (const [text, more] of [["Calendar"], ["Contacts"], ["Messages"], ["Settings", "Rules"], ["Mail", "Starred"]]) {
        await open(text === "Mail" ? "/engage/calendar" : "/engage/mail/inbox");
        await until("the screen", there);
        await run(`window.fetch = () => new Promise(() => {})`);
        for (const name of [text, more].filter(Boolean)) {
          if (w < 500) { if (await run(`(() => { const p = document.querySelector("aside[data-mode=overlay]"); const r = p?.getBoundingClientRect(); return !p || p.inert || r.width === 0 || r.right <= 0 || r.left >= innerWidth; })()`)) await press("Show menu"); await wait(300); }
          await press(name, "aside:not([inert]) button");
        }
        await until("it saying so", `document.querySelector("main").innerText.includes("Loading…")`);
        await wait(300);
        await picture(`loading-${w}-${text.toLowerCase()}`);
      }
    }

    // Empty: somebody who has just begun.
    await control("clear");
    for (const w of [1440, 390]) {
      await size(w);
      for (const [path, name] of screens) {
        await open("/engage/" + path);
        await until(name + " being there", there);
        await picture(`empty-${w}-${name}`);
      }
    }
    await size(1440);
    await open("/engage/mail/inbox");
    await see("No mail account yet");
    await press("Add an account");
    await see("Fastmail");
  },
  { width: 1440, strict: true },
);
