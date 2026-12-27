import { messageOf, useToasts } from "@twodb/app-kit";
import { Button, Field, Input, Stack, Switch, Text, Textarea } from "@twodb/blocks";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { Methods } from "../host.ts";
import type { Preference, Settings } from "../api/membrain.ts";
import { setUnsaved } from "../lib/unsaved.ts";
import { changed, useHost, useRead } from "../parts/data.ts";

export const useSettings = () => useRead("settings", "membrain.settings.get", {});
const KEY = ["settings", "membrain.settings.get" satisfies keyof Methods, {}];

/** Saves one change after the other, each on top of what the server gave last. */
export function useSave() {
  const host = useHost();
  const client = useQueryClient();
  const { toast } = useToasts();
  const last = useRef<Promise<unknown>>(Promise.resolve());
  return useCallback(
    (change: Partial<Preference>): Promise<boolean> => {
      const mine = last.current.then(async () => {
        const now = client.getQueryData<Settings>(KEY);
        if (!now) return false;
        try {
          const preference = await host.call("membrain.preference.save", { preference: { ...now.preference, ...change } });
          client.setQueryData<Settings>(KEY, (s) => s && { ...s, preference });
          return true;
        } catch (e) {
          toast(messageOf(e), { tone: "error" });
          await changed(client, "settings");
          return false;
        }
      });
      last.current = mine;
      return mine;
    },
    [host, client, toast],
  );
}

/** Something that is on or off. */
export function Toggle({ label, hint, on, disabled, onChange }: { label: string; hint?: ReactNode; on: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  const id = useId();
  return (
    <Stack direction="row" gap="md" align="center" justify="between">
      <Stack grow>
        <Text as="span" id={id}>
          {label}
        </Text>
        {hint ? (
          <Text as="div" variant="hint">
            {hint}
          </Text>
        ) : null}
      </Stack>
      <Switch aria-labelledby={id} checked={on} disabled={disabled} onCheckedChange={onChange} />
    </Stack>
  );
}
/** A text with its own button to save it. */
export function TextSetting({ label, hint, value, rows = 1, placeholder, max, onSave }: { label: string; hint?: ReactNode; value: string; rows?: number; placeholder?: string; max?: number; onSave: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState(value);
  const [busy, setBusy] = useState(false);
  const was = useRef(value);
  // Changed on another device: it is shown, unless something else is being written here.
  useEffect(() => {
    setText((t) => (t === was.current ? value : t));
    was.current = value;
  }, [value]);
  const differs = text !== value;
  const me = useRef({});
  useEffect(() => {
    const it = me.current;
    setUnsaved(it, differs);
    return () => setUnsaved(it, false);
  }, [differs]);
  const save = async () => {
    setBusy(true);
    await onSave(text);
    setBusy(false);
  };
  const more = { value: text, placeholder, maxLength: max, onChange: (e: { target: { value: string } }) => setText(e.target.value) };
  return (
    <Stack gap="sm">
      <Field label={label} hint={hint}>
        {rows > 1 ? <Textarea rows={rows} {...more} /> : <Input {...more} onKeyDown={(e) => e.key === "Enter" && differs && void save()} />}
      </Field>
      {differs ? (
        <Stack direction="row" gap="sm">
          <Button size="sm" loading={busy} onClick={() => void save()}>
            Save
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setText(value)}>
            Do not change
          </Button>
        </Stack>
      ) : null}
    </Stack>
  );
}
