import {
  Archive,
  ArchiveRestore,
  Ellipsis,
  LayoutDashboard,
  Maximize2,
  Pin,
  PinOff,
  RefreshCw,
  Search,
  Sparkles,
  UsersRound,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  Alert,
  Badge,
  BarChart,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CheckRow,
  CheckRows,
  ChoiceChips,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  Figure,
  Figures,
  Grid,
  IconButton,
  Input,
  ItemCard,
  ItemCardAction,
  Meter,
  Page,
  PageHeader,
  PaneHead,
  Property,
  PropertyList,
  PropertyValue,
  Section,
  Select,
  Skeleton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Text,
  Tile,
  useLargeViewport,
} from "../../src";
import { root } from "./mock";
import { niriPath, surfacePath, useMembrain } from "./store";
import type { Surface, SurfaceId } from "./types";

type GlanceFilter = "all" | "pinned" | "nora" | "archived";

function SurfaceOverflow({ surface, size }: { surface: Surface; size?: "md" | "lg" }) {
  const { updateSurface } = useMembrain();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={`Options for ${surface.title}`} size={size}>
          <Ellipsis />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={8}>
        <DropdownMenuItem onSelect={() => updateSurface(surface.id, { pinned: !surface.pinned })}>
          {surface.pinned ? <PinOff /> : <Pin />} {surface.pinned ? "Unpin" : "Pin to sidebar"}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => updateSurface(surface.id, { archived: !surface.archived })}>
          {surface.archived ? <ArchiveRestore /> : <Archive />} {surface.archived ? "Restore from archive" : "Archive"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Glance gallery: card grid replacing the old cramped list, with Pinned & All sections. */
export function GlanceGalleryPage() {
  const { surfaces, state, query, go, setQuery } = useMembrain();
  const initialFilter = (query.get("filter") as GlanceFilter | null) ?? "all";
  const [filter, setFilter] = useState<GlanceFilter>(initialFilter);
  const [search, setSearch] = useState("");

  const all = state === "empty" ? [] : surfaces;
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return all.filter((s) => {
      if (filter === "archived") {
        if (!s.archived) return false;
      } else {
        if (s.archived) return false;
        if (filter === "pinned" && !s.pinned) return false;
        if (filter === "nora" && s.niri !== null) return false;
      }
      if (!q) return true;
      return `${s.title} ${s.summary} ${s.niri?.name ?? "Nora"}`.toLowerCase().includes(q);
    });
  }, [all, filter, search]);

  const pinned = filter === "all" && !search.trim() ? filtered.filter((s) => s.pinned) : [];
  const rest = filter === "all" && !search.trim() ? filtered.filter((s) => !s.pinned) : filtered;

  const setTab = (next: GlanceFilter) => {
    setFilter(next);
    setQuery({ filter: next === "all" ? null : next });
  };

  const renderCard = (s: Surface) => (
    <ItemCard
      key={s.id}
      hatched={s.pinned}
      media={<Tile name={s.title} icon={s.pinned ? <Pin /> : <LayoutDashboard />} />}
      title={s.title}
      description={s.summary}
      href={`#${surfacePath(s.id)}`}
      onOpen={() => go(surfacePath(s.id))}
      badge={
        <ItemCardAction>
          <SurfaceOverflow surface={s} />
        </ItemCardAction>
      }
      footer={
        <>
          <span role="presentation">{s.niri ? s.niri.name : "Nora"}</span>
          <span role="presentation">Updated {s.changed}</span>
        </>
      }
    >
      <Stack direction="row" gap="xs" wrap>
        {s.highlights.map((h) => (
          <Badge key={h.label} size="sm" variant="outline">
            {h.label}: {h.value}
          </Badge>
        ))}
      </Stack>
    </ItemCard>
  );

  return (
    <Page as="div" width="wide">
      <PageHeader
        title="Glance"
        description="Live interactive screens built by Nora and your Niris for dashboards, trackers, and reviews you revisit."
      />

      {state === "loading" ? (
        <Grid columns="cards" gap="lg">
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
        </Grid>
      ) : (
        <Stack gap="lg">
          <Stack direction="row" gap="sm" align="center" wrap justify="between">
            <ChoiceChips<GlanceFilter>
              label="Filter surfaces"
              value={filter}
              onChange={setTab}
              options={[
                { value: "all", label: "All" },
                { value: "pinned", label: "Pinned" },
                { value: "nora", label: "By Nora" },
                { value: "archived", label: "Archived" },
              ]}
            />
            <div className="w-full sm:w-72">
              <Input
                aria-label="Search Glance surfaces"
                placeholder="Search surfaces…"
                startIcon={<Search />}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </Stack>

          {filtered.length ? (
            <Stack gap="xl">
              {pinned.length ? (
                <Section level={2} title="Pinned">
                  <Grid columns="cards" gap="lg">
                    {pinned.map(renderCard)}
                  </Grid>
                </Section>
              ) : null}
              {rest.length ? (
                <Section level={2} title={pinned.length ? "Recent" : undefined}>
                  <Grid columns="cards" gap="lg">
                    {rest.map(renderCard)}
                  </Grid>
                </Section>
              ) : null}
            </Stack>
          ) : (
            <EmptyState
              icon={<LayoutDashboard />}
              title={search ? "No matching surfaces" : filter === "archived" ? "Nothing archived" : "No Glance surfaces yet"}
              description={
                search
                  ? "Try a different keyword or filter."
                  : filter === "archived"
                    ? "Archived surfaces stay here until you restore them."
                    : "Ask Nora for something you check often — like open release blockers or Q2 renewals — and she will build a live surface."
              }
              action={
                !search && filter !== "archived" ? (
                  <Button variant="secondary" onClick={() => go(root)}>
                    Ask Nora to build one
                  </Button>
                ) : undefined
              }
            />
          )}
        </Stack>
      )}
    </Page>
  );
}

export function SurfaceHeaderActions({ surface }: { surface: Surface }) {
  const { updateSurface, go, sendToNora } = useMembrain();
  const large = useLargeViewport();
  return (
    <>
      <Button
        size="xs"
        variant="ghost"
        onClick={() => updateSurface(surface.id, { pinned: !surface.pinned })}
      >
        {surface.pinned ? <PinOff /> : <Pin />} {large ? (surface.pinned ? "Unpin" : "Pin") : ""}
      </Button>
      <Button
        size="xs"
        variant="secondary"
        onClick={() => {
          sendToNora(`Refresh the ${surface.title} Glance surface with the latest numbers.`);
          go(root);
        }}
      >
        <Sparkles /> {large ? "Ask Nora to refresh" : "Refresh"}
      </Button>
      <SurfaceOverflow surface={surface} size={large ? "md" : "lg"} />
    </>
  );
}

export function SurfaceDetailPane({
  id,
  inSide = false,
  onClose,
}: {
  id: string;
  inSide?: boolean;
  onClose?: () => void;
}) {
  const { surfaces, state, go, openBeside, updateSurface } = useMembrain();
  const surface = surfaces.find((s) => s.id === id);

  if (!surface) {
    return (
      <Stack fill grow>
        {inSide ? <PaneHead title="Surface" onBack={onClose} onClose={onClose} /> : null}
        <EmptyState
          size="fill"
          icon={<LayoutDashboard />}
          title="This surface is not there any more"
          description="It may have been deleted by Nora or removed in another session."
          action={<Button variant="secondary" onClick={() => (inSide ? onClose?.() : go(`${root}/glance`))}>Back to Glance</Button>}
        />
      </Stack>
    );
  }

  return (
    <Stack fill grow scroll={inSide ? "y" : "none"}>
      {inSide ? (
        <PaneHead
          title={surface.title}
          about={`${surface.niri?.name ?? "Nora"} · Updated ${surface.changed}`}
          onBack={onClose}
          onClose={onClose}
        >
          <IconButton
            label={surface.pinned ? "Unpin" : "Pin"}
            size="lg"
            onClick={() => updateSurface(surface.id, { pinned: !surface.pinned })}
          >
            {surface.pinned ? <PinOff /> : <Pin />}
          </IconButton>
          <IconButton
            label="Open full page"
            size="lg"
            onClick={() => {
              openBeside(undefined);
              go(surfacePath(surface.id));
            }}
          >
            <Maximize2 />
          </IconButton>
        </PaneHead>
      ) : null}

      <Page as="div" width="wide" padding="md">
        <Stack gap="lg">
          {state === "working" ? (
            <Alert tone="info" icon title="Updating surface">
              Sent your action to {surface.niri?.name ?? "Nora"}. This surface refreshes automatically when done.
            </Alert>
          ) : null}
          {state === "failed" ? (
            <Alert tone="danger" icon title="Action could not be completed">
              “Sync from Tacktick” failed because the workspace token needs a refresh.
            </Alert>
          ) : null}
          {state === "stale" ? (
            <Alert tone="warning" icon title="Surface updated in the meantime">
              A newer revision arrived while you clicked. Review the latest data and try again.
            </Alert>
          ) : null}
          {surface.archived ? (
            <Alert
              tone="info"
              icon
              action={{ label: "Restore", onClick: () => updateSurface(surface.id, { archived: false }) }}
            >
              This surface is archived.
            </Alert>
          ) : null}

          <SurfaceBody id={surface.id} />

          <Stack direction="row" gap="sm" align="center" wrap divider="top" padding="sm">
            <Text type="caption">Built by</Text>
            {surface.niri ? (
              <Button
                size="xs"
                variant="secondary"
                onClick={() => {
                  openBeside(undefined);
                  go(niriPath(surface.niri!.id));
                }}
              >
                <UsersRound /> {surface.niri.name}
              </Button>
            ) : (
              <Badge size="sm">Nora</Badge>
            )}
            <Text type="caption">· Revision {surface.revision} · Updated {surface.changed}</Text>
          </Stack>
        </Stack>
      </Page>
    </Stack>
  );
}

function SurfaceBody({ id }: { id: SurfaceId }) {
  if (id === "sprint-triage") return <SprintTriageSurface />;
  if (id === "daily-brief") return <DailyBriefSurface />;
  if (id === "vendor-spend") return <VendorSpendSurface />;
  return <InboxTriageSurface />;
}

function SprintTriageSurface() {
  const { toast } = useMembrain();
  const [tab, setTab] = useState<"blockers" | "checklist">("blockers");
  const [owner, setOwner] = useState("all");
  const [checks, setChecks] = useState<Record<string, boolean>>({
    "chk-1": true,
    "chk-2": false,
    "chk-3": false,
    "chk-4": true,
  });
  const [syncing, setSyncing] = useState(false);

  const tickets = [
    { id: "TT-418", title: "Mobile checkout sheet clips Pay button on 390px Safari", owner: "Unassigned", severity: "Blocker", status: "Fix verified" },
    { id: "TT-422", title: "Webhook retry cap resets after cold worker restart", owner: "Leo Santos", severity: "Blocker", status: "Draft PR" },
    { id: "TT-425", title: "Invoice PDF export omits VAT note for EU accounts", owner: "Maya Patel", severity: "High", status: "In QA" },
  ].filter((t) => owner === "all" || t.owner === owner);

  const doneCount = Object.values(checks).filter(Boolean).length;

  return (
    <Stack gap="lg">
      <Figures>
        <Figure label="Open blockers" value="2" hint="Down from 5 yesterday" />
        <Figure label="QA readiness" value="9 / 11" hint="82% verified" />
        <Figure label="p95 checkout" value="412 ms" hint="Target < 450 ms" />
      </Figures>

      <Stack direction="row" gap="sm" align="center" justify="between" wrap>
        <ChoiceChips<"blockers" | "checklist">
          label="Surface view"
          value={tab}
          onChange={setTab}
          options={[
            { value: "blockers", label: "Blockers (3)" },
            { value: "checklist", label: `Launch checklist (${doneCount}/4)` },
          ]}
        />
        <Stack direction="row" gap="sm" align="center">
          {tab === "blockers" ? (
            <Select
              aria-label="Filter by owner"
              value={owner}
              onValueChange={setOwner}
              options={[
                { value: "all", label: "All owners" },
                { value: "Unassigned", label: "Unassigned" },
                { value: "Leo Santos", label: "Leo Santos" },
                { value: "Maya Patel", label: "Maya Patel" },
              ]}
            />
          ) : null}
          <Button
            size="sm"
            variant="secondary"
            loading={syncing}
            onClick={() => {
              setSyncing(true);
              window.setTimeout(() => {
                setSyncing(false);
                toast("Synced latest ticket states from Tacktick");
              }, 500);
            }}
          >
            <RefreshCw /> Sync
          </Button>
        </Stack>
      </Stack>

      {tab === "blockers" ? (
        <Card>
          <CardHeader>
            <CardTitle>Release 2.1 tickets</CardTitle>
            <CardDescription>Live slice synced from Tacktick before the 11:00 review.</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Ticket</TableHead>
                  <TableHead>Issue</TableHead>
                  <TableHead>Owner</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tickets.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell><Text as="code" type="code">{t.id}</Text></TableCell>
                    <TableCell wrap>{t.title}</TableCell>
                    <TableCell>{t.owner}</TableCell>
                    <TableCell>
                      <Badge size="sm" tone={t.severity === "Blocker" ? "danger" : "warning"}>{t.status}</Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Cut checklist</CardTitle>
            <CardDescription>Checking an item sends an immediate surface update to Release triage.</CardDescription>
          </CardHeader>
          <CardContent>
            <CheckRows label="Launch checklist">
              {[
                ["chk-1", "Database migration rollback tested on staging"],
                ["chk-2", "Confirm TT-418 safe-area fix included in v2.1"],
                ["chk-3", "Approve 10% rollout brief with Maya Patel"],
                ["chk-4", "Alert webhook thresholds verified in Sentry"],
              ].map(([key, label]) => (
                <CheckRow
                  key={key}
                  whole
                  label={label!}
                  done={!!checks[key!]}
                  onDone={(on) => {
                    setChecks((c) => ({ ...c, [key!]: on }));
                    toast(on ? "Marked complete" : "Reopened item");
                  }}
                >
                  <Text as="span">{label}</Text>
                </CheckRow>
              ))}
            </CheckRows>
          </CardContent>
        </Card>
      )}
    </Stack>
  );
}

function DailyBriefSurface() {
  const { toast } = useMembrain();
  return (
    <Stack gap="lg">
      <Figures>
        <Figure label="Meetings today" value="3" hint="2h 15m total" />
        <Figure label="Deep work left" value="3h 40m" hint="Next open block 12:00" />
        <Figure label="Waiting replies" value="2" hint="Maya, Leo" />
      </Figures>

      <Meter label="Weekly focus time goal" part={0.74} value="14.8 of 20 hrs" />

      <Grid columns="up-to-2" gap="lg">
        <Card>
          <CardHeader>
            <CardTitle>Schedule</CardTitle>
            <CardDescription>Synced from Engage Calendar</CardDescription>
          </CardHeader>
          <CardContent>
            <PropertyList label="Today's meetings">
              <Property name="09:30"><PropertyValue>Design sync · Sofia Lind</PropertyValue></Property>
              <Property name="11:00"><PropertyValue>Release 2.1 review · Atlas team</PropertyValue></Property>
              <Property name="14:30"><PropertyValue>Customer onboarding check-in</PropertyValue></Property>
            </PropertyList>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Needs your reply</CardTitle>
            <CardDescription>Unread threads with direct mentions</CardDescription>
          </CardHeader>
          <CardContent>
            <Stack gap="md">
              <PropertyList label="Replies">
                <Property name="Maya Patel"><PropertyValue>Confirming 10% rollout in Spring launch brief</PropertyValue></Property>
                <Property name="Leo Santos"><PropertyValue>Draft PR ready for TT-422 retry cap</PropertyValue></Property>
              </PropertyList>
              <Stack direction="row" gap="sm" wrap>
                <Button size="sm" variant="primary" onClick={() => toast("Confirmed 10% rollout with Maya (mock)")}>
                  Confirm 10% rollout
                </Button>
                <Button size="sm" variant="secondary" onClick={() => toast("Opened Leo's draft PR notes (mock)", "info")}>
                  Review TT-422
                </Button>
              </Stack>
            </Stack>
          </CardContent>
        </Card>
      </Grid>
    </Stack>
  );
}

function VendorSpendSurface() {
  const { toast } = useMembrain();
  const [trimmed, setTrimmed] = useState(false);

  return (
    <Stack gap="lg">
      <Figures>
        <Figure label="Q2 monthly total" value={trimmed ? "$3,670" : "$3,940"} hint="4 contracts > $500/mo" />
        <Figure label="Unused seats" value={trimmed ? "0" : "3"} hint={trimmed ? "Trim request drafted" : "Datadog Pro · $270/mo"} />
        <Figure label="Next renewal" value="9 days" hint="Apr 21 · Datadog Pro" />
      </Figures>

      <Card>
        <CardHeader>
          <CardTitle>Monthly spend by vendor</CardTitle>
          <CardDescription>Recurring contracts extracted from Engage invoices and Finance notes.</CardDescription>
        </CardHeader>
        <CardContent>
          <BarChart
            label="Monthly vendor spend in USD"
            labels="all"
            bars={[
              { label: "Datadog", value: trimmed ? 1150 : 1420, title: `Datadog Pro: $${trimmed ? 1150 : 1420}/mo` },
              { label: "Cloudflare", value: 980, title: "Cloudflare Business: $980/mo" },
              { label: "Postmark", value: 840, title: "Postmark Transactional: $840/mo" },
              { label: "Linear", value: 700, title: "Linear Plus: $700/mo" },
            ]}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Renewal schedule</CardTitle>
        </CardHeader>
        <CardContent>
          <Stack gap="md">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Vendor</TableHead>
                  <TableHead>Monthly</TableHead>
                  <TableHead>Renews</TableHead>
                  <TableHead>Note</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell>Datadog Pro</TableCell>
                  <TableCell>{trimmed ? "$1,150" : "$1,420"}</TableCell>
                  <TableCell>Apr 21</TableCell>
                  <TableCell wrap>{trimmed ? "3 seats queued for removal" : "3 inactive seats ($270/mo savings)"}</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>Cloudflare Business</TableCell>
                  <TableCell>$980</TableCell>
                  <TableCell>Apr 28</TableCell>
                  <TableCell wrap>Usage within plan</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>Postmark</TableCell>
                  <TableCell>$840</TableCell>
                  <TableCell>May 14</TableCell>
                  <TableCell wrap>Volume up 12% MoM</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>Linear Plus</TableCell>
                  <TableCell>$700</TableCell>
                  <TableCell>Jun 01</TableCell>
                  <TableCell wrap>Annual lock ends in June</TableCell>
                </TableRow>
              </TableBody>
            </Table>
            <Stack direction="row" gap="sm" wrap>
              <Button
                size="sm"
                variant={trimmed ? "secondary" : "primary"}
                onClick={() => {
                  setTrimmed(!trimmed);
                  toast(trimmed ? "Reverted seat trim preview" : "Queued 3 Datadog seats for removal");
                }}
              >
                {trimmed ? "Undo seat trim" : "Trim 3 idle Datadog seats"}
              </Button>
            </Stack>
          </Stack>
        </CardContent>
      </Card>
    </Stack>
  );
}

function InboxTriageSurface() {
  return (
    <Stack gap="lg">
      <Figures>
        <Figure label="Launch replies" value="42" hint="All answered" />
        <Figure label="Feature requests" value="14" hint="Filed in Tacktick" />
        <Figure label="Avg response" value="38m" hint="During launch week" />
      </Figures>
      <Card>
        <CardHeader>
          <CardTitle>Summary</CardTitle>
          <CardDescription>Archived after launch week wrapped up.</CardDescription>
        </CardHeader>
        <CardContent>
          <Text type="body-muted">
            All 42 customer replies from the March launch were categorized into onboarding questions (19), feature requests (14), and billing inquiries (9).
          </Text>
        </CardContent>
      </Card>
    </Stack>
  );
}
