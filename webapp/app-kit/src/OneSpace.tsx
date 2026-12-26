import { useQueries, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, CenteredPage, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger, FormDialog, Select, Stack, Text } from "@twodb/blocks";
import { Boxes, ChevronDown, Plus } from "lucide-react";
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Route, Routes, useLocation, useNavigate, type Location } from "react-router";
import { messageOf, type Space, type SpaceId } from "./lib/index.ts";

export interface SpacePickerProps {
  workspaces: { id: string; name: string }[];
  workspace: string;
  onWorkspace: (id: string) => void;
  /** All of the workspace. */
  spaces: Space[];
  /** None while there is none, or the one in the address is gone. */
  space?: SpaceId;
  onSpace: (id: SpaceId) => void;
  /** Where spaces are made. Only for the owner of the workspace. */
  onManage?: () => void;
}
/** Above the menu of an app that works in exactly one space at a time. */
export function SpacePicker({ workspaces, workspace, onWorkspace, spaces, space, onSpace, onManage }: SpacePickerProps) {
  const name = spaces.find((s) => s.id === space)?.name;
  return (
    <Stack gap="sm">
      {workspaces.length > 1 ? <Select aria-label="Workspace" value={workspace} onValueChange={onWorkspace} options={workspaces.map((w) => ({ value: w.id, label: w.name }))} searchable={workspaces.length > 8} /> : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="control" size="compact" width="full" align="start" aria-label={name ? `Space: ${name}` : "Choose a space"}>
            <Boxes />
            <Text as="span" truncate grow>
              {name ?? "Choose a space"}
            </Text>
            <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuLabel>Spaces</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={space ?? ""} onValueChange={(id) => id !== space && onSpace(id)}>
            {spaces.map((s) => (
              <DropdownMenuRadioItem key={s.id} value={s.id}>
                {s.name}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          {onManage ? (
            <DropdownMenuItem onSelect={onManage}>
              <Plus /> New space
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem disabled>Only the owner makes spaces</DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </Stack>
  );
}

/** What is given to the screens for one space. */
export interface InSpace {
  workspace: string;
  space: Space;
  spaces: Space[];
  /** In front of every address of the screens: `/<space>`. */
  base: string;
  above: ReactNode;
  /** Looks whether the space is still there, after an error that may mean that it is not. */
  check: () => void;
}
export interface OneSpaceProps {
  /** Of the app, for pages without a space. */
  name: string;
  workspaces: { id: string; name: string; is_owner: boolean }[];
  /** For an address that names no space. */
  workspace: string;
  onWorkspace: (id: string) => void;
  spacesOf: (workspace: string) => Promise<Space[]>;
  /** The one that was open last. Only ids are kept. */
  last: { get: (workspace: string) => string | null | undefined; set: (workspace: string, space: SpaceId) => void };
  /** Whether something was written that is only on this page. */
  unsaved: () => boolean;
  /** Saves it. Gives false if that did not work. */
  save: () => Promise<boolean>;
  /** Opens the page where the owner makes spaces. */
  onManage: (workspace: string) => void;
  /** Begins anew for another space. */
  children: (at: InSpace) => ReactNode;
}
/** Of a query that does not belong to a space. */
const OWN = ["account", "homes", "about", "me", "spaces"];

interface Shown {
  workspace: string;
  space: Space;
}
/**
 * Shows an app in the space that its address begins with: `/<space>/..`. So a link opens the right one, "back" works, and two
 * tabs can show two spaces. It needs a router and a `QueryClientProvider` around it, and works in a website and in an app.
 *
 * Before another space is shown, the page is saved. Until then the old one stays, with its own address.
 */
export function OneSpace({ name, workspaces, workspace, onWorkspace, spacesOf, last, unsaved, save, onManage, children }: OneSpaceProps) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const asked = location.pathname.split("/")[1] || undefined;
  const home = workspaces.find((w) => w.id === workspace)!;
  const [elsewhere, setElsewhere] = useState(false);
  const lists = useQueries({
    queries: workspaces.map((w) => ({ queryKey: ["spaces", w.id], queryFn: () => spacesOf(w.id), staleTime: 60_000, enabled: w.id === workspace || elsewhere })),
  });
  const listOf = (id: string) => lists[workspaces.findIndex((w) => w.id === id)];
  const known = listOf(workspace)?.data;
  const order = [home, ...workspaces.filter((w) => w !== home)];
  const owner = asked ? order.find((w) => listOf(w.id)?.data?.some((s) => s.id === asked)) : undefined;
  const target: Shown | undefined = owner && { workspace: owner.id, space: listOf(owner.id)!.data!.find((s) => s.id === asked)! };

  /** An address that was looked for everywhere, with lists that are not older than the question. */
  const [searched, setSearched] = useState<string>();
  const missing = !!known && !!asked && !target;
  useEffect(() => {
    if (!missing || searched === asked) return;
    let live = true;
    setElsewhere(true);
    void Promise.allSettled(workspaces.map((w) => client.fetchQuery({ queryKey: ["spaces", w.id], queryFn: () => spacesOf(w.id), staleTime: 0 }))).then((all) => {
      // Without all answers nobody knows whether it is gone.
      if (live && all.every((a) => a.status === "fulfilled")) setSearched(asked);
    });
    return () => void (live = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each address
  }, [missing, asked, searched]);
  const gone = missing && searched === asked;

  // Without a space in the address: the last one, else the first.
  const first = known?.find((s) => s.id === last.get(workspace)) ?? known?.[0];
  useEffect(() => {
    if (!asked && first) void navigate(`/${first.id}`, { replace: true });
  }, [asked, first, navigate]);

  const [shown, setShown] = useState<Shown>();
  const [asking, setAsking] = useState(false);
  /** Where the shown space was when the address went elsewhere. */
  const kept = useRef<Location>(location);
  const here = !!shown && shown.space.id === asked;
  if (here) kept.current = location;
  const next = target ? target.space.id : gone ? "gone" : !asked && known && !known.length ? "none" : undefined;
  const nextKey = `${next} ${target?.workspace ?? workspace}`;
  const turn = useRef(0);
  const enter = () => {
    // What is in memory belongs to the other space.
    if (shown) client.removeQueries({ predicate: ({ queryKey: [k] }) => !OWN.includes(k as string) });
    setAsking(false);
    setShown(target);
    if (!target) return;
    last.set(target.workspace, target.space.id);
    if (target.workspace !== workspace) onWorkspace(target.workspace);
  };
  useEffect(() => {
    const mine = ++turn.current;
    setAsking(false);
    if (!next || (here && target)) return;
    if (!shown || !unsaved()) return enter();
    // It was deleted while it was open, so there is no place any more to save to.
    if (here) return setAsking(true);
    void save().then((ok) => {
      if (mine !== turn.current) return;
      if (ok) enter();
      else setAsking(true);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when there is something else to show
  }, [nextKey, here]);

  const check = useCallback(() => void client.invalidateQueries({ queryKey: ["spaces"] }), [client]);
  const stay = () => {
    if (!shown) return;
    setAsking(false);
    if (here) return;
    if (shown.workspace !== workspace) onWorkspace(shown.workspace);
    void navigate(kept.current);
  };
  const picker = (w: string, space?: SpaceId) => (
    <SpacePicker
      workspaces={workspaces}
      workspace={w}
      onWorkspace={(id) => (onWorkspace(id), void navigate("/"))}
      spaces={listOf(w)?.data ?? []}
      space={space}
      onSpace={(id) => void navigate(`/${id}`)}
      onManage={workspaces.find((x) => x.id === w)?.is_owner ? () => onManage(w) : undefined}
    />
  );
  if (shown) {
    // Renamed meanwhile, maybe.
    const space = listOf(shown.workspace)?.data?.find((s) => s.id === shown.space.id) ?? shown.space;
    const at: InSpace = { workspace: shown.workspace, space, spaces: listOf(shown.workspace)?.data ?? [space], base: `/${space.id}`, above: picker(shown.workspace, space.id), check };
    return (
      <>
        <Routes location={here ? location : kept.current}>
          {/* Not ":space/*": the addresses of the screens begin with the space, and would be looked for behind it. */}
          <Route path="*" element={<Fragment key={space.id}>{children(at)}</Fragment>} />
        </Routes>
        <FormDialog open={asking} onOpenChange={(open) => !open && stay()} title="Not saved" submitLabel="Leave without saving" submitVariant="danger" cancelLabel="Stay here" onSubmit={enter}>
          <Text variant="muted">
            {here ? `The space “${space.name}” was deleted, with something that you wrote and that is not saved. Stay to copy your text. If you leave, it is lost.` : `Something that you wrote in “${space.name}” could not be saved. If you leave, it is lost.`}
          </Text>
        </FormDialog>
      </>
    );
  }
  const failed = lists.find((l) => l.error && !l.data);
  if (failed)
    return (
      <CenteredPage title={name}>
        <Alert tone="danger" action={{ label: "Try again", onClick: () => void Promise.all(lists.filter((l) => l.error).map((l) => l.refetch())).then(() => setSearched(undefined)) }}>
          {messageOf(failed.error)}
        </Alert>
      </CenteredPage>
    );
  if (gone)
    return (
      <CenteredPage title="This space is gone" description="It was deleted, or you are not in its workspace any more.">
        {picker(workspace)}
      </CenteredPage>
    );
  if (next === "none")
    return (
      <CenteredPage title="No space yet" description={home.is_owner ? `${name} sorts everything into spaces. Make the first one.` : `${name} sorts everything into spaces. The owner of the workspace “${home.name}” has to make one first.`}>
        <Stack gap="md">
          {home.is_owner ? (
            <Button onClick={() => onManage(workspace)}>
              <Plus /> New space
            </Button>
          ) : null}
          {workspaces.length > 1 ? <Select aria-label="Workspace" value={workspace} onValueChange={onWorkspace} options={workspaces.map((w) => ({ value: w.id, label: w.name }))} /> : null}
        </Stack>
      </CenteredPage>
    );
  return null;
}

