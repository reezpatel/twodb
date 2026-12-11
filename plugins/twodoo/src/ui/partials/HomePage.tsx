import { useMemo } from "react";
import { EmptyState, Grid, ListCard, Page, PageToolbar, Stack, Text } from "@twodb/blocks";
import { useTwoDoo } from "../lib/twoodoo-context";
import type { TaskList } from "../lib/twoodoo-client";

/**
 * Home — one section per Space, each listing its task lists with open/due-today rollups (TickTick-style).
 */
export function HomePage() {
  const app = useTwoDoo();

  const listsBySpace = useMemo(() => {
    const map = new Map<string, TaskList[]>();
    for (const list of app.lists) {
      const existing = map.get(list.spaceId) ?? [];
      existing.push(list);
      map.set(list.spaceId, existing);
    }
    return map;
  }, [app.lists]);

  return (
    <Page width="wide" padding="md">
      <PageToolbar
        sticky={false}
        title="Home"
        subtitle={app.counts ? `${app.counts.today} due today · ${app.counts.all} open · ${app.counts.completed} done` : undefined}
      />

      {app.spaces.length === 0 && app.loading && <EmptyState size="sm" title="Loading…" />}

      <Stack gap="xl">
        {app.spaces.map((space) => {
          const lists = listsBySpace.get(space.id) ?? [];
          return (
            <Stack key={space.id} as="section" gap="md">
              <Text variant="label">{space.name}</Text>
              {lists.length === 0 ? (
                <EmptyState size="sm" title="No lists yet — create one from the sidebar" />
              ) : (
                <Grid columns="auto-md">
                  {lists.map((list) => (
                    <ListCard key={list.id} name={list.name} openCount={list.openCount} dueTodayCount={list.dueTodayCount} onClick={() => app.setView({ kind: "list", listId: list.id })} />
                  ))}
                </Grid>
              )}
            </Stack>
          );
        })}
      </Stack>
    </Page>
  );
}
