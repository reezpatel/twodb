import { AskDialog, messageOf } from "@twodb/app-kit";
import { Button, Chip, Field, FormDialog, IconButton, Input, Row, Rows, Select, Text, Textarea } from "@twodb/blocks";
import { KeyRound, Plug, Trash2 } from "lucide-react";
import { useState } from "react";
import type { McpServerRow, Shared } from "../api/decode.ts";
import { useDecode } from "../parts/context.tsx";
import { useAction } from "../parts/data.ts";
import { many } from "../parts/show.tsx";
import { OnOff } from "./Subagents.tsx";
import { ScopeFields } from "./Scopes.tsx";
import { goodName, linesOf, ListPage, pairsOf, pairsText, toName } from "./parts.tsx";
import { useHubOrNever } from "./use.ts";

/** Which `${NAME}` are used but have no value. */
export function wanted(s: Pick<McpServerRow, "arguments" | "variables" | "headers" | "address">): string[] {
  const all = [...s.arguments, ...Object.values(s.variables), ...Object.values(s.headers), s.address ?? ""].join("\n");
  return [...new Set([...all.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)].map((m) => m[1]!))];
}

const missingOf = (s: McpServerRow) => wanted(s).filter((n) => !s.secrets.includes(n));

export function McpServersPage() {
  const { shared, me } = useDecode();
  const [secrets, setSecrets] = useState<string>();
  const open = shared!.mcp_servers.find((s) => s.id === secrets);
  return (
    <>
      <ListPage<McpServerRow & { raw?: Raw }>
        title="MCP servers"
        one="server"
        about="Tools from other programs. A command runs on the worker of the agent; an address is called from there."
        icon={<Plug />}
        items={shared!.mcp_servers}
        describe={(s) => s.address ?? [s.command, ...s.arguments].join(" ")}
        badge={(s) => (missingOf(s).length ? <Chip readOnly dot size="sm" tone="warning">Secret missing</Chip> : null)}
        more={(s, ready) => (
          <Field label="Secrets" hint={ready ? undefined : "Save your changes first."}>
            <Button type="button" variant="secondary" disabled={!ready} onClick={() => setSecrets(s.id)}>
              <KeyRound /> {missingOf(s).length ? `${missingOf(s).length} without a value` : many(s.secrets.length, "secret")}
            </Button>
          </Field>
        )}
        fresh={{ edited_at: 0, edited_by: me!.user, name: "", address: "", command: null, arguments: [], headers: {}, variables: {}, secrets: [], enabled: true, scopes: null }}
        scoped
        good={(s) => goodName(s.name) && !!(s.address ?? s.command)?.trim()}
        toShared={({ raw, ...row }) => ({ McpServer: { row: raw ? { ...row, ...read(raw, row) } : row } }) as Shared}
        toId={(s) => ({ McpServer: { id: s.id } })}
        edit={(s, set) => <Fields s={s} set={set} />}
      />
      {open ? <Secrets server={open} onClose={() => setSecrets(undefined)} /> : null}
    </>
  );
}
/** As it is typed, so that lines that are not finished stay as they are. */
interface Raw {
  arguments: string;
  headers: string;
  variables: string;
}
const read = (r: Raw, s: McpServerRow) => (s.address === null ? { arguments: linesOf(r.arguments), variables: pairsOf(r.variables, "="), headers: {} } : { headers: pairsOf(r.headers, ":"), arguments: [], variables: {} });
function Fields({ s, set }: { s: McpServerRow & { raw?: Raw }; set: (c: Partial<McpServerRow & { raw?: Raw }>) => void }) {
  const raw = s.raw ?? { arguments: s.arguments.join("\n"), headers: pairsText(s.headers, ": "), variables: pairsText(s.variables, "=") };
  const type = (change: Partial<Raw>) => set({ raw: { ...raw, ...change } });
  const remote = s.address !== null;
  return (
    <>
      <Field label="Name" hint="Small letters, digits and -">
        <Input value={s.name} onChange={(e) => set({ name: toName(e.target.value) })} autoFocus />
      </Field>
      <Field label="Kind">
        <Select value={remote ? "address" : "command"} onValueChange={(kind) => set(kind === "address" ? { address: s.address ?? "", command: null } : { address: null, command: s.command ?? "" })} options={[{ value: "address", label: "An address" }, { value: "command", label: "A command on the worker" }]} />
      </Field>
      {remote ? (
        <>
          <Field label="Address">
            <Input value={s.address!} onChange={(e) => set({ address: e.target.value })} placeholder="https://example.com/mcp" />
          </Field>
          <Field label="Headers" hint="Name: value, one in each line. ${NAME} stands for a secret.">
            <Textarea rows={3} value={raw.headers} onChange={(e) => type({ headers: e.target.value })} placeholder="Authorization: Bearer ${TOKEN}" />
          </Field>
        </>
      ) : (
        <>
          <Field label="Command">
            <Input value={s.command ?? ""} onChange={(e) => set({ command: e.target.value })} placeholder="npx" />
          </Field>
          <Field label="Arguments" hint="One in each line. ${NAME} stands for a secret.">
            <Textarea rows={4} value={raw.arguments} onChange={(e) => type({ arguments: e.target.value })} />
          </Field>
          <Field label="Environment" hint="NAME=value, one in each line. ${NAME} stands for a secret.">
            <Textarea rows={3} value={raw.variables} onChange={(e) => type({ variables: e.target.value })} />
          </Field>
        </>
      )}
      <ScopeFields one="server" value={s.scopes} set={(scopes) => set({ scopes })} />
      <OnOff on={s.enabled} set={(enabled) => set({ enabled })} />
    </>
  );
}

function Secrets({ server, onClose }: { server: McpServerRow; onClose: () => void }) {
  const { host } = useHubOrNever();
  const missing = missingOf(server);
  const [name, setName] = useState(missing[0] ?? "");
  const [value, setValue] = useState("");
  const [remove, setRemove] = useState<string>();
  const save = useAction(() => host.call("decode.mcp_server.set_secret", { server: server.id, name: name.trim(), value }), ["shared"], () => (setName(""), setValue("")));
  if (remove)
    return (
      <AskDialog title={`Delete the secret ${remove}?`} submit="Delete" areas={["shared"]} run={() => host.call("decode.mcp_server.set_secret", { server: server.id, name: remove, value: null })} onClose={() => setRemove(undefined)}>
        The server does not get it any more.
      </AskDialog>
    );
  return (
    <FormDialog open onOpenChange={onClose} title={`Secrets of ${server.name}`} description="They are encrypted and can never be read here again. Only workers get them, to start the server." submitLabel="Save" cancelLabel="Close" busy={save.isPending} submitDisabled={!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name.trim()) || !value} error={save.error && messageOf(save.error)} onSubmit={() => save.mutate()}>
      {server.secrets.length ? (
        <Rows>
          {server.secrets.map((n) => (
            <Row key={n} title={n} actions={<IconButton label={`Delete ${n}`} variant="danger" type="button" onClick={() => setRemove(n)}><Trash2 /></IconButton>} />
          ))}
        </Rows>
      ) : null}
      {missing.length ? <Text variant="hint">Used, but without a value: {missing.join(", ")}</Text> : null}
      <Field label="Name" hint="An existing one gets the new value.">
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="TOKEN" />
      </Field>
      <Field label="Value">
        <Input type="password" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} />
      </Field>
    </FormDialog>
  );
}
