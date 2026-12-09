import * as React from "react";
import { Popover as PopoverPrimitive } from "radix-ui";
import { Check, Download, Loader2, LogOut, Plus, UserRound } from "lucide-react";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  IconRailItem,
  Input,
  Label,
  SpacePicker,
  type SpaceOption,
} from "@twodb/blocks";

export type ConsoleWorkspace = { workspace_id: string; name: string; role: string };

export interface ConsoleUserPopoverProps {
  userName: string;
  workspaceId: string;
  workspaces: ConsoleWorkspace[];
  spaces: SpaceOption[];
  /** Selected space ids; empty = all spaces. */
  spaceIds: string[];
  canInstall: boolean;
  signingOut: boolean;
  onWorkspaceChange: (workspaceId: string) => void;
  onSpaceChange: (ids: string[]) => void;
  onInstall: () => void;
  onSignOut: () => void;
  onCreateWorkspace: (name: string) => Promise<void>;
}

export function ConsoleUserPopover(props: ConsoleUserPopoverProps) {
  const [open, setOpen] = React.useState(false);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  const [creating, setCreating] = React.useState(false);
  const [createError, setCreateError] = React.useState("");

  return (
    <>
      <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
        <PopoverPrimitive.Trigger asChild>
          <IconRailItem icon={UserRound} label="User and workspace" />
        </PopoverPrimitive.Trigger>
        <PopoverPrimitive.Portal>
          <PopoverPrimitive.Content
            data-slot="console-user-popover"
            side="right"
            align="end"
            sideOffset={10}
            avoidCollisions={false}
            className="z-50 w-72 rounded-[12px] border border-outline bg-popover p-2 text-ink shadow-lg outline-none"
          >
            <div className="px-2 pb-3 pt-2">
              <p className="truncate text-sm font-medium text-ink">{props.userName}</p>
            </div>
            <div className="border-t border-outline/60 pt-2">
              <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Workspace</p>
              <div role="radiogroup" aria-label="Workspace" className="space-y-0.5">
                {props.workspaces.map((workspace) => {
                  const selected = workspace.workspace_id === props.workspaceId;
                  return (
                    <button
                      key={workspace.workspace_id}
                      type="button"
                      role="radio"
                      aria-label={workspace.name}
                      aria-checked={selected}
                      onClick={() => {
                        props.onWorkspaceChange(workspace.workspace_id);
                        setOpen(false);
                      }}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-[6px] px-2 py-2 text-left text-[13px] text-muted-foreground outline-none transition-colors hover:bg-paper-grid hover:text-ink focus-visible:bg-paper-grid focus-visible:text-ink"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium text-ink">{workspace.name}</span>
                        <span className="mt-0.5 block text-[11px] capitalize">{workspace.role}</span>
                      </span>
                      {selected && <Check className="size-4 shrink-0 text-ink" aria-hidden />}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setName("");
                  setCreateError("");
                  setCreateOpen(true);
                }}
                className="mt-1 flex w-full cursor-pointer items-center gap-2 rounded-[6px] px-2 py-2 text-left text-[13px] text-muted-foreground outline-none transition-colors hover:bg-paper-grid hover:text-ink focus-visible:bg-paper-grid focus-visible:text-ink"
              >
                <Plus className="size-4 shrink-0" aria-hidden />
                Create workspace
              </button>
            </div>
            <div className="mt-2 border-t border-outline/60 pt-2">
              <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Spaces</p>
              <div className="px-2 pb-1">
                <SpacePicker spaces={props.spaces} selected={props.spaceIds} onChange={props.onSpaceChange} />
              </div>
            </div>
            <div className="mt-2 space-y-0.5 border-t border-outline/60 pt-2">
              {props.canInstall && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    props.onInstall();
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-[6px] px-2 py-2 text-left text-[13px] text-muted-foreground outline-none transition-colors hover:bg-paper-grid hover:text-ink focus-visible:bg-paper-grid focus-visible:text-ink"
                >
                  <Download className="size-4 shrink-0" aria-hidden />
                  Install console
                </button>
              )}
              <button
                type="button"
                aria-label="Sign out"
                disabled={props.signingOut}
                onClick={props.onSignOut}
                className="flex w-full cursor-pointer items-center gap-2 rounded-[6px] px-2 py-2 text-left text-[13px] text-destructive outline-none transition-colors hover:bg-destructive/10 focus-visible:bg-destructive/10 disabled:pointer-events-none disabled:opacity-50"
              >
                <LogOut className="size-4 shrink-0" aria-hidden />
                {props.signingOut ? "Signing out…" : "Sign out"}
              </button>
            </div>
          </PopoverPrimitive.Content>
        </PopoverPrimitive.Portal>
      </PopoverPrimitive.Root>

      <Dialog
        open={createOpen}
        onOpenChange={(next) => {
          if (!creating) setCreateOpen(next);
        }}
      >
        <DialogContent
          className="max-w-sm"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            document.getElementById("create-workspace-name")?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>Create workspace</DialogTitle>
            <DialogDescription>A separate space for your plugins, data, and collaborators.</DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-4"
            onSubmit={async (event) => {
              event.preventDefault();
              setCreating(true);
              setCreateError("");
              try {
                await props.onCreateWorkspace(name.trim());
                setCreateOpen(false);
              } catch (error) {
                setCreateError(error instanceof Error ? error.message : "Unable to create workspace");
              } finally {
                setCreating(false);
              }
            }}
          >
            <div className="grid gap-2">
              <Label htmlFor="create-workspace-name">Name</Label>
              <Input
                id="create-workspace-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Workspace name"
                required
                maxLength={80}
                disabled={creating}
              />
            </div>
            {createError && (
              <p role="alert" className="rounded-md border border-pin/40 bg-pin/10 px-3 py-2 text-sm text-pin">
                {createError}
              </p>
            )}
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="ghost" disabled={creating}>
                  Cancel
                </Button>
              </DialogClose>
              <Button type="submit" disabled={creating || !name.trim()} className="gap-2">
                {creating && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {creating ? "Creating…" : "Create workspace"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
