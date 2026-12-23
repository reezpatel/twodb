import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { createEngageClient, listSpaces, type Account, type Contact, type ContactDraft, type Folder, type SmsView } from "../lib/engage-client";

export type EngageTab = "mail" | "calendar" | "contacts" | "messages";
const emptyContact: ContactDraft = { name: "", email: "", phone: "", company: "", notes: "", pinned: false };

export function useEngage(host: ConsolePluginContext) {
  const spaceKey = JSON.stringify(host.spaceIds);
  const client = useMemo(() => createEngageClient(host), [host.pluginId, host.workspaceId, host.userId, spaceKey]);
  const [spaces, setSpaces] = useState<{ id: string; name: string }[]>([]);
  const [spaceId, setSpaceId] = useState("");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [tab, setTab] = useState<EngageTab>("mail");
  const [accountId, setAccountId] = useState("");
  const [folders, setFolders] = useState<Folder[]>([]);
  const [folderId, setFolderId] = useState("");
  const [smsView, setSmsView] = useState<SmsView>("inbox");
  const [settings, setSettings] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const lock = useRef(false);
  useEffect(() => {
    if (host.routePath?.replace(/\/+$/, "") === "/oauth/callback" || new URLSearchParams(window.location.search).get("google") === "connected")
      setSettings(true);
  }, [host.routePath]);

  const account = accounts.find((item) => item.id === accountId);
  const folder = folders.find((item) => item.id === folderId) ?? folders[0];

  useEffect(() => {
    let active = true;
    setLoading(true);
    listSpaces(host.workspaceId)
      .then((available) => {
        if (!active) return;
        const selected = JSON.parse(spaceKey) as string[];
        const effective = selected.length ? available.filter((space) => selected.includes(space.id)) : available;
        setSpaces(effective);
        setSpaceId((current) => (effective.some((space) => space.id === current) ? current : (effective[0]?.id ?? "")));
      })
      .catch((cause) => active && setError(cause.message))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [host.workspaceId, spaceKey]);

  useEffect(() => {
    let active = true;
    if (!spaceId) {
      setAccounts([]);
      setAccountId("");
      return;
    }
    setLoading(true);
    client
      .listAccounts(spaceId)
      .then((rows) => {
        if (!active) return;
        setAccounts(rows);
        setAccountId((current) => (rows.some((row) => row.id === current) ? current : (rows[0]?.id ?? "")));
      })
      .catch((cause) => active && setError(cause.message))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [client, spaceId, revision]);

  useEffect(() => {
    let active = true;
    setFolderId("");
    if (!accountId || tab !== "mail") {
      setFolders([]);
      return;
    }
    client
      .listFolders(accountId)
      .then((rows) => {
        if (!active) return;
        setFolders(rows);
        setFolderId(rows[0]?.id ?? "");
      })
      .catch((cause) => active && setError(cause.message));
    return () => {
      active = false;
    };
  }, [client, accountId, tab, revision]);

  const perform = useCallback(async (run: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await run();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }, []);
  const refresh = () => setRevision((value) => value + 1);
  const selectTab = (next: EngageTab) => {
    setTab(next);
    setSettings(false);
    setError("");
    setNotice("");
    if (next === "messages") return;
    const eligible = next === "calendar" ? accounts.filter((item) => item.provider === "gmail") : accounts;
    if (!eligible.some((item) => item.id === accountId)) setAccountId(eligible[0]?.id ?? "");
  };
  const selectSpace = (next: string) => {
    setSpaceId(next);
    setAccountId("");
    setFolderId("");
    setSettings(false);
    setError("");
    setNotice("");
  };

  return {
    client,
    spaces,
    spaceId,
    selectSpace,
    accounts,
    account,
    accountId,
    setAccountId,
    tab,
    selectTab,
    folders,
    folder,
    folderId,
    setFolderId,
    smsView,
    setSmsView,
    settings,
    setSettings,
    loading,
    busy,
    error,
    setError,
    notice,
    setNotice,
    revision,
    refresh,
    syncMail: () =>
      account &&
      perform(async () => {
        const result = await client.syncMail(account.id);
        setNotice(`Mail synced: ${result.imported} new, ${result.updated} refreshed.`);
        refresh();
      }),
    createFolder: (name: string) =>
      account &&
      perform(async () => {
        await client.createFolder(account.id, name);
        setNotice("Local folder created. Provider folders were not changed.");
        refresh();
      }),
    deleteFolder: () =>
      account &&
      folder?.kind === "custom" &&
      perform(async () => {
        await client.deleteFolder(account.id, folder.id);
        setFolderId("");
        setNotice("Local folder deleted; messages moved to Inbox.");
        refresh();
      }),
    moveMessage: (messageId: string, destination: string) =>
      account &&
      perform(async () => {
        await client.moveMessage(account.id, messageId, destination);
        setNotice("Message moved only in TwoDB.");
        refresh();
      }),
    saveContact: (contact: Contact | null, draft: ContactDraft) =>
      account &&
      perform(async () => {
        if (contact) await client.updateContact(account.id, contact.id, draft);
        else await client.createContact(account.id, draft);
        setNotice("Contact saved only in TwoDB.");
        refresh();
      }),
    deleteContact: (contact: Contact) =>
      account &&
      perform(async () => {
        await client.deleteContact(account.id, contact.id);
        setNotice("Local contact deleted.");
        refresh();
      }),
    emptyContact: () => ({ ...emptyContact }),
  };
}
