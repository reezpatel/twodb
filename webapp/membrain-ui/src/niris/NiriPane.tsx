import { Chat, STATUS } from "@twodb/agent-chat";
import { Loaded, messageOf, useToasts } from "@twodb/app-kit";
import { Badge, Button, Dialog, DialogContent, DialogHeader, DialogTitle, EmptyState, IconButton, PaneHead, Property, PropertyList, PropertyValue, Stack, Text } from "@twodb/blocks";
import { Info, LayoutDashboard, Square } from "lucide-react";
import { useMemo, useState } from "react";
import type { NiriDetails, NiriInfo } from "../api/membrain.ts";
import { niriChat, niriHost } from "../lib/hosts.ts";
import { count } from "../lib/text.ts";
import { useShows } from "../parts/context.tsx";
import { useHost, useRead } from "../parts/data.ts";
import { useOpen } from "../parts/nav.ts";

/** One worker: everything it does, and where one writes to it. */
export function NiriPane({ id, onBack, onClose }: { id: NiriInfo["id"]; onBack: () => void; onClose?: () => void }) {
  const host = useHost();
  const { toast } = useToasts();
  const read = useRead("niris", "membrain.niri.get", { niri: id });
  const chat = useMemo(() => niriHost(host, id), [host, id]);
  const [details, setDetails] = useState(false);
  const info = read.data?.info;
  const busy = info?.status === "working" || info?.status === "waiting";
  return (
    <>
      <PaneHead title={info?.name ?? "Niri"} about={info ? `${STATUS[info.status]}${info.archived ? " · Archived" : ""}` : undefined} onBack={onBack} onClose={onClose}>
        {busy ? (
          <IconButton label="Stop this Niri" size="lg" onClick={() => void chat.stop().catch((e) => toast(messageOf(e), { tone: "error" }))}>
            <Square />
          </IconButton>
        ) : null}
        {info ? (
          <IconButton label="Details" size="lg" onClick={() => setDetails(true)}>
            <Info />
          </IconButton>
        ) : null}
      </PaneHead>
      <Loaded of={read}>{(d) => <Chat key={id} chat={niriChat(d.info)} host={chat} empty={<EmptyState title="It begins in a moment" description={d.info.task} />} />}</Loaded>
      {details && read.data ? <Details of={read.data} onClose={() => setDetails(false)} /> : null}
    </>
  );
}

function Details({ of: d, onClose }: { of: NiriDetails; onClose: () => void }) {
  const show = useShows();
  const open = useOpen();
  const { info } = d;
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent size="lg" scroll="body">
        <DialogHeader>
          <DialogTitle>{info.name}</DialogTitle>
        </DialogHeader>
        <Text variant="muted">It keeps what it began with, also if the settings change.</Text>
        <PropertyList label="Details">
          <Property name="Task">
            <PropertyValue>{info.task}</PropertyValue>
          </Property>
          <Property name="Result">
            <PropertyValue>{info.reply ? "Nora gets it" : "On its own: Nora only hears if something goes wrong"}</PropertyValue>
          </Property>
          <Property name="Began">
            <PropertyValue>{show.full(info.created)}</PropertyValue>
          </Property>
          <Property name="Template">
            <PropertyValue>{info.template ?? "None"}</PropertyValue>
          </Property>
          <Property name="Model">
            <PropertyValue>{info.model || "That of the first account"}</PropertyValue>
          </Property>
          <Property name="Spaces">
            <PropertyValue>{d.spaces.join(", ") || "None"}</PropertyValue>
          </Property>
          <Property name="Tools">
            <PropertyValue>{d.tools.join(", ") || "All that Nora has"}</PropertyValue>
          </Property>
          <Property name="Commands">
            <PropertyValue>{d.machine ? `${d.machine}, in ${d.folder}` : "None"}</PropertyValue>
          </Property>
          <Property name="Tokens">
            <PropertyValue>
              {count(d.input)} read, {count(d.output)} written
            </PropertyValue>
          </Property>
          {d.instructions ? (
            <Property name="Instructions">
              <PropertyValue>{d.instructions}</PropertyValue>
            </Property>
          ) : null}
        </PropertyList>
        {d.surfaces.length ? (
          <Stack direction="row" gap="xs" wrap align="center">
            <Badge>In Glance</Badge>
            {d.surfaces.map((s) => (
              <Button key={s.id} size="sm" variant="secondary" onClick={() => (onClose(), open(s))}>
                <LayoutDashboard /> {s.name}
              </Button>
            ))}
          </Stack>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
