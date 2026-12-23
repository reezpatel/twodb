"use strict";
const content = document.getElementById("content");
const message = document.getElementById("message");
const title = document.getElementById("title");

/** Makes an element. Text is never read as HTML. */
function el(tag, props, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children.filter((c) => c != null));
  return e;
}
function show(text) {
  message.textContent = text || "";
  message.hidden = !text;
}
async function send(path, body) {
  const options = body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
  const reply = await fetch("/auth/" + path, options);
  const json = await reply.json().catch(() => ({ message: "The server cannot be reached." }));
  if (!reply.ok) throw Object.assign(new Error(json.message), json);
  return json;
}
function button(text, action, main) {
  const b = el("button", { type: "button", textContent: text, className: main ? "main" : "" });
  b.onclick = async () => {
    show();
    const all = [...document.querySelectorAll("button")];
    all.forEach((x) => (x.disabled = true));
    try {
      await action();
    } catch (e) {
      // The browser says this if the user closes its window.
      show(e.name === "NotAllowedError" ? "Cancelled, or there is no passkey for this server." : e.name === "InvalidStateError" ? "This device has a passkey for you already." : e.message);
    } finally {
      all.forEach((x) => (x.disabled = false));
    }
  };
  return b;
}
function field(label, props) {
  const input = el("input", { type: "text", autocomplete: "off", spellcheck: false, ...props });
  return [el("label", {}, label, input), input];
}

const bytes = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const text = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const ids = (list) => (list || []).map((c) => ({ ...c, id: bytes(c.id) }));

async function usePasskey() {
  const { publicKey: ask } = await send("passkey/ask", {});
  const got = await navigator.credentials.get({ publicKey: { ...ask, challenge: bytes(ask.challenge), allowCredentials: ids(ask.allowCredentials) } });
  const r = got.response;
  await send("passkey/check", {
    id: got.id,
    rawId: text(got.rawId),
    type: got.type,
    extensions: got.getClientExtensionResults(),
    response: {
      authenticatorData: text(r.authenticatorData),
      clientDataJSON: text(r.clientDataJSON),
      signature: text(r.signature),
      userHandle: r.userHandle && text(r.userHandle),
    },
  });
}
async function createPasskey(name) {
  const { publicKey: ask } = await send("passkey/create", { name });
  const publicKey = { ...ask, challenge: bytes(ask.challenge), user: { ...ask.user, id: bytes(ask.user.id) }, excludeCredentials: ids(ask.excludeCredentials) };
  const got = await navigator.credentials.create({ publicKey });
  await send("passkey/created", {
    id: got.id,
    rawId: text(got.rawId),
    type: got.type,
    extensions: got.getClientExtensionResults(),
    response: { attestationObject: text(got.response.attestationObject), clientDataJSON: text(got.response.clientDataJSON), transports: got.response.getTransports?.() },
  });
}

function signIn(s) {
  title.textContent = s.new_server ? "Set up this server" : "Sign in to TwoDB";
  const [setup, code] = field("Setup code, from the log of the server");
  const [nameLabel, name] = field("Your name", { autocomplete: "name", maxLength: 60 });
  const [recovery, recoveryCode] = field("Recovery code");
  const ready = () => (s.new_server ? send("ticket", { setup: code.value }) : null);
  const step = (action) => async () => {
    await ready();
    await action();
    await load();
  };
  const providers = s.providers.map((p) =>
    button("Continue with " + p.name, async () => {
      await ready();
      location.href = (await send("provider/" + p.id, {})).open;
    }),
  );
  const create = button("Create account with a passkey", step(() => createPasskey(name.value)), s.new_server);
  content.replaceChildren(
    ...(s.new_server
      ? [el("p", {}, "You are the first user, and will be its super admin."), setup, nameLabel, create, ...providers]
      : [
          s.invite ? el("p", {}, `${s.invite.by} invites you to “${s.invite.workspace}”.`) : "",
          button("Use a passkey", step(usePasskey), true),
          ...providers,
          el("details", { open: !!s.invite }, el("summary", {}, "New here?"), nameLabel, create),
          el("details", {}, el("summary", {}, "Lost your passkey?"), recovery, button("Use the recovery code", step(() => send("recover", { code: recoveryCode.value })))),
        ]),
  );
}

function signedIn(s) {
  title.textContent = "Hello, " + s.user.name;
  const boxes = s.user.workspaces.map((w) => [w, el("input", { type: "checkbox", checked: w.open || s.user.workspaces.length === 1 })]);
  const open = async () => {
    const to = (await send("finish", { workspaces: boxes.filter(([, b]) => b.checked).map(([w]) => w.id) })).open;
    title.textContent = "Done";
    content.replaceChildren(el("p", {}, "You can close this page."), button("Open the app again", () => (location.href = to)));
    location.href = to;
  };
  const codes = el("div");
  const newCodes = async () => {
    const list = (await send("recovery-codes", {})).codes;
    codes.replaceChildren(el("p", {}, "Keep these somewhere safe. Each works once. Earlier ones no longer work."), el("pre", {}, list.join("\n")));
  };
  const more = el(
    "details",
    { open: !s.user.passkeys && !s.user.providers.length },
    el("summary", {}, "Ways to sign in"),
    el("p", {}, `${s.user.passkeys} passkeys, ${s.user.recovery_codes} recovery codes`),
    button("Add a passkey on this device", async () => {
      await createPasskey("");
      await load();
    }),
    ...s.providers.filter((p) => !s.user.providers.includes(p.id)).map((p) => button("Add " + p.name, async () => (location.href = (await send("provider/" + p.id, {})).open))),
    button("New recovery codes", newCodes),
    codes,
  );
  content.replaceChildren(
    ...(s.app
      ? [el("p", {}, `Which workspaces should “${s.app}” have?`), ...boxes.map(([w, b]) => el("label", {}, b, " " + w.name)), button("Continue", open, true)]
      : [el("p", {}, "Your account is ready. Now sign in with the app.")]),
    more,
  );
}

async function load() {
  const s = await send("state");
  (s.user ? signedIn : signIn)(s);
  show(s.message?.message);
}
(async () => {
  // After the #, so it never gets into a log.
  const invite = new URLSearchParams(location.hash.slice(1)).get("invite");
  let problem;
  if (invite) {
    history.replaceState(null, "", "/auth/continue");
    await send("ticket", { invite }).catch((e) => (problem = e));
  }
  await load();
  if (problem) show(problem.message);
})().catch((e) => show(e.message));
