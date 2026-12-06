import { useMail } from "./hooks/useMail";
import { AccountForm } from "./partials/AccountForm";
import { ComposeForm } from "./partials/ComposeForm";
import { SettingsForm } from "./partials/SettingsForm";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";

export function App({ host }: { host: ConsolePluginContext }) {
  const m = useMail(host);
  return (
    <div className="mail-app">
      <aside>
        <h1>TwoMail</h1>
        <p>Your mail, in one place.</p>
        <label>
          Account
          <select disabled={m.busy} value={m.accountId} onChange={(e) => m.selectAccount(e.target.value)}>
            {m.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <nav>
          {["inbox", "sent"].map((f) => (
            <button key={f} aria-current={m.folder === f ? "page" : undefined} onClick={() => m.setFolder(f as "inbox" | "sent")}>
              {f === "inbox" ? "Inbox" : "Sent / delivery status"}
            </button>
          ))}
        </nav>
        <button disabled={m.busy} onClick={() => m.setShowSetup(true)}>
          Connect account
        </button>
        <button disabled={m.busy} onClick={m.openSettings}>
          Settings
        </button>
      </aside>
      <main>
        <header>
          <h2>{m.showSettings ? "Settings" : m.folder === "inbox" ? "Inbox" : "Sent"}</h2>
          <div>
            <button disabled={!m.accountId || m.busy} onClick={m.sync}>
              Sync inbox
            </button>{" "}
            <button className="primary" disabled={!m.accountId || m.busy} onClick={m.newMessage}>
              Compose
            </button>
          </div>
        </header>
        {m.error && (
          <p className="error" role="alert">
            {m.error}
          </p>
        )}
        {m.notice && <p role="status">{m.notice}</p>}
        {m.showSettings ? (
          <SettingsForm value={m.settings} onChange={m.setSettings} busy={m.busy} onSubmit={m.saveSettings} onClose={m.closeSettings} />
        ) : m.showSetup ? (
          <AccountForm value={m.setup} onChange={m.setSetup} spaces={m.spaces} busy={m.busy} onSubmit={m.connect} onClose={() => m.setShowSetup(false)} />
        ) : m.compose ? (
          <ComposeForm
            value={m.compose}
            onChange={m.setCompose}
            busy={m.busy}
            onSend={m.send}
            onClose={() => m.setCompose(null)}
            from={m.accounts.find((a) => a.id === m.accountId)?.address ?? ""}
          />
        ) : (
          <div className="workspace">
            <section aria-label="Messages" aria-busy={m.loading}>
              {m.loading ? (
                <p>Loading messages…</p>
              ) : !m.messages.length ? (
                <p>No messages. Connect an account and sync its inbox.</p>
              ) : (
                m.messages.map((msg) => (
                  <button className="message-row" key={msg.id} onClick={() => m.setSelected(msg)}>
                    <strong>{msg.subject || "(no subject)"}</strong>
                    <small>{msg.sender}</small>
                    <small>
                      {new Date(msg.date).toLocaleString()} · {msg.status}
                    </small>
                  </button>
                ))
              )}
              <p>Latest 100 stored messages shown. Sync imports the latest 100 inbox messages under 2 MB each.</p>
            </section>
            {m.selected && (
              <article className="panel">
                <h2>{m.selected.subject}</h2>
                <p>
                  From: {m.selected.sender}
                  <br />
                  To: {m.selected.recipient}
                  <br />
                  {m.selected.status}
                </p>
                <pre>{m.selected.text}</pre>
              </article>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
