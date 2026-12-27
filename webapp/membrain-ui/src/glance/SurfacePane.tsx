import { codeOf, messageOf, newId, useToasts } from "@twodb/app-kit";
import { Alert, Button, EmptyState, Page, PaneHead, Stack, Text } from "@twodb/blocks";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PressInfo, SurfaceInfo, SurfacePiece } from "../api/membrain.ts";
import { follow } from "../lib/follow.ts";
import { get, kept, withEntered, type Component, type Entered } from "../lib/surface.ts";
import { useShows } from "../parts/context.tsx";
import { useHost } from "../parts/data.ts";
import { useOpen } from "../parts/nav.ts";
import { Drawn, type Control } from "./Drawn.tsx";
import { SurfaceMenu } from "./SurfaceList.tsx";

type Whole = Extract<SurfacePiece, { kind: "surface" }>;
const NONE: Entered = new Map();

/** One surface, always as the server has it now. What is entered stays on this screen until a control sends it. */
export function SurfacePane({ id, onBack, onClose }: { id: SurfaceInfo["id"]; onBack: () => void; onClose?: () => void }) {
  const host = useHost();
  const show = useShows();
  const open = useOpen();
  const { toast } = useToasts();
  const [now, setNow] = useState<Whole>();
  const [gone, setGone] = useState(false);
  const [offline, setOffline] = useState<string>();
  const [entered, setEntered] = useState<Entered>(NONE);
  /** Controls whose press the server has not confirmed: which press, by the place of the control. */
  const [presses, setPresses] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    const stop = new AbortController();
    void follow(
      {
        offline: setOffline,
        open: (stop, heard) =>
          host.stream(
            "membrain.glance.open",
            { surface: id },
            (p) => {
              heard();
              if (p.kind !== "surface") return;
              setNow(p);
              setEntered((e) => kept(e, p.data));
            },
            stop,
            heard,
          ),
      },
      stop.signal,
    ).then((why) => why !== "stopped" && setGone(true));
    return () => stop.abort();
  }, [host, id]);

  const data = useMemo(() => withEntered(now?.data, entered), [now, entered]);
  const latest = useRef({ data: now?.data, entered });
  latest.current = { data: now?.data, entered };
  const enter = useCallback((place: string, value: unknown) => setEntered((e) => new Map(e).set(place, { value, was: get(latest.current.data, place) })), []);
  const act = useCallback<Control["act"]>(
    (at, { name, context }, changed) => {
      const press = newId<"Pressed">();
      setPresses((all) => new Map(all).set(at, press));
      if (changed) enter(changed.place, changed.value);
      host.call("membrain.glance.act", { id: press, surface: id, name, context, entered: changed ? { path: changed.place, value: changed.value } : null }).catch((e) => {
        setPresses((all) => new Map([...all].filter(([k]) => k !== at)));
        if (changed) setEntered((all) => new Map([...all].filter(([k]) => k !== changed.place)));
        toast(codeOf(e) === "membrain.glance.stale" ? "This surface has changed meanwhile. Try it again." : messageOf(e), { tone: "error" });
      });
    },
    [host, id, enter, toast],
  );
  const states = useMemo(() => {
    const known = new Map(now?.presses.map((p) => [p.id as string, p]));
    return new Map([...presses].map(([at, press]) => [at, known.get(press)] as const));
  }, [now, presses]);
  // A box whose press failed goes back to what the server has.
  useEffect(() => {
    const failed = [...states].filter(([, p]) => p && ["failed", "unknown"].includes(p.state)).map(([at]) => at);
    if (failed.length) setEntered((all) => new Map([...all].filter(([place]) => !failed.includes(`box ${place}`))));
  }, [states]);
  const control = useMemo<Control>(() => ({ act, enter, stateOf: (at) => (states.has(at) ? (states.get(at) ?? "sent") : undefined) }), [act, enter, states]);
  const openPage = host.openPage;
  const parts = useMemo(() => new Map((now?.components as Component[] | undefined)?.map((c) => [c.id, c])), [now]);

  const info = now?.info;
  const last = now?.presses.at(-1);
  return (
    <>
      <PaneHead title={info?.title ?? "Surface"} about={info ? `${info.niri?.name ?? "Nora"} · ${show.short(info.changed)}` : undefined} onBack={onBack} onClose={onClose}>
        {info && !gone ? <SurfaceMenu of={info} size="lg" /> : null}
      </PaneHead>
      {gone ? (
        <EmptyState size="fill" title="This surface is not there any more" action={<Button onClick={onBack}>To Glance</Button>} />
      ) : (
        <Page as="div" padding="md">
          <Stack gap="md">
            {offline ? <Alert tone="warning">{offline}</Alert> : null}
            {last ? <Last press={last} /> : null}
            {now ? <Drawn parts={parts} data={data} control={control} openPage={openPage} /> : offline ? null : <Text variant="muted">Loading…</Text>}
            {info ? (
              <Stack direction="row" gap="sm" align="center" wrap>
                <Text variant="caption">Made by</Text>
                <Button size="xs" variant="link" onClick={() => (info.niri ? open(info.niri) : onBack())} disabled={!info.niri}>
                  {info.niri?.name ?? "Nora"}
                </Button>
              </Stack>
            ) : null}
          </Stack>
        </Page>
      )}
    </>
  );
}
/** The controls show their own state; this is for what an agent does with a press, and why something failed. */
function Last({ press: p }: { press: PressInfo }) {
  if (p.state === "working" && p.agent) return <Alert tone="info">Sent. The surface changes when it is done.</Alert>;
  if (p.state === "failed" || p.state === "unknown") return <Alert tone="danger" title={p.state === "unknown" ? "It is not known whether this was done" : "This did not work"}>{p.error ?? `“${p.name}” could not be done.`}</Alert>;
  return p.error ? <Alert tone="warning">{p.error}</Alert> : null;
}
