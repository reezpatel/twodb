import { useEffect, useMemo, useRef, useState } from "react";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { createTwoMailClient, listSpaces, type Account, type Message } from "../lib/twomail-client";

export type { Account, Message };
export interface Setup {
  spaceId: string;
  name: string;
  address: string;
  username: string;
  password: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
}
export interface Compose {
  requestId: string;
  to: string;
  subject: string;
  text: string;
}

/** Original TwoMail state machine; only its transport is adapted to the console plugin host. */
export function useMail(host: ConsolePluginContext) {
  const spaceKey = JSON.stringify(host.spaceIds);
  const client = useMemo(() => createTwoMailClient(host), [host.pluginId, host.workspaceId, host.userId, spaceKey]);
  const [accounts, setAccounts] = useState<Account[]>([]),
    [accountId, setAccountId] = useState("");
  const [spaces, setSpaces] = useState<{ id: string; name: string }[]>([]);
  const [setup, setSetup] = useState<Setup>({
    spaceId: "",
    name: "",
    address: "",
    username: "",
    password: "",
    imapHost: "",
    imapPort: 993,
    smtpHost: "",
    smtpPort: 465,
    smtpSecure: true,
  });
  const [showSetup, setShowSetup] = useState(false),
    [showSettings, setShowSettings] = useState(false),
    [settings, setSettings] = useState(""),
    [folder, setFolder] = useState<"inbox" | "sent">("inbox"),
    [messages, setMessages] = useState<Message[]>([]),
    [selected, setSelected] = useState<Message | null>(null),
    [compose, setCompose] = useState<Compose | null>(null);
  const [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [revision, setRevision] = useState(0);
  const lock = useRef(false);

  useEffect(() => {
    let active = true;
    Promise.all([client.listAccounts(), listSpaces(host.workspaceId)])
      .then(([rows, availableSpaces]) => {
        if (!active) return;
        const selectedSpaceIds = JSON.parse(spaceKey) as string[];
        const allowed = new Set(selectedSpaceIds);
        const scopedSpaces = selectedSpaceIds.length ? availableSpaces.filter((space) => allowed.has(space.id)) : availableSpaces;
        setAccounts(rows);
        setAccountId(rows[0]?.id ?? "");
        setSpaces(scopedSpaces);
        setSetup((value) => ({ ...value, spaceId: scopedSpaces[0]?.id ?? "" }));
        if (!showSettings) setShowSetup(!rows.length);
      })
      .catch((cause) => {
        if (active) setError(cause.message);
      });
    return () => {
      active = false;
    };
  }, [client, host.workspaceId, spaceKey, showSettings]);

  useEffect(() => {
    let active = true;
    setSelected(null);
    if (!accountId) {
      setMessages([]);
      return;
    }
    setLoading(true);
    client
      .listMessages(accountId, folder)
      .then((rows) => {
        if (active) setMessages(rows);
      })
      .catch((cause) => {
        if (active) setError(cause.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [client, accountId, folder, revision]);

  async function perform(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  return {
    accounts,
    accountId,
    selectAccount: (id: string) => {
      setAccountId(id);
      setCompose(null);
    },
    spaces,
    setup,
    setSetup,
    showSetup,
    setShowSetup,
    showSettings,
    settings,
    setSettings,
    openSettings: () =>
      perform(async () => {
        const current = await client.getSettings();
        setSettings(current.allowedHosts.join("\n"));
        setShowSetup(false);
        setCompose(null);
        setShowSettings(true);
      }),
    closeSettings: () => setShowSettings(false),
    saveSettings: () =>
      perform(async () => {
        const allowedHosts = settings
          .split(/[\n,]+/)
          .map((host) => host.trim())
          .filter(Boolean);
        const saved = await client.updateSettings(allowedHosts);
        setSettings(saved.allowedHosts.join("\n"));
        setNotice(`Saved ${saved.allowedHosts.length} allowed mail host${saved.allowedHosts.length === 1 ? "" : "s"}. Changes apply immediately.`);
      }),
    folder,
    setFolder,
    messages,
    selected,
    setSelected,
    compose,
    setCompose,
    busy,
    loading,
    error,
    notice,
    connect: () =>
      perform(async () => {
        const { spaceId, name, address, ...connection } = setup;
        const account = await client.createAccount({ spaceId, name, address, connection });
        setAccounts((rows) => [...rows, account]);
        setAccountId(account.id);
        setSetup((value) => ({ ...value, password: "" }));
        setShowSetup(false);
        setNotice("Account verified. Sync inbox to import messages.");
      }),
    sync: () =>
      perform(async () => {
        const result = await client.syncAccount(accountId);
        setNotice(`Imported ${result.imported} messages.`);
        setRevision((value) => value + 1);
      }),
    newMessage: () => setCompose({ requestId: crypto.randomUUID(), to: "", subject: "", text: "" }),
    send: () =>
      perform(async () => {
        if (!compose) return;
        await client.sendMessage({ ...compose, accountId });
        setCompose(null);
        setFolder("sent");
        setRevision((value) => value + 1);
        setNotice("SMTP server accepted the message. This does not guarantee recipient delivery.");
      }),
  };
}
