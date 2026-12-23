import { Button, PageHeader, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Text } from "@twodb/blocks";
import { useState } from "react";
import { time, useRead } from "../parts/data.ts";
import { Loaded } from "../parts/Loaded.tsx";

export function AdminLog() {
  const log = useRead("kernel.admin.log", {});
  const users = useRead("kernel.admin.users", {});
  const workspaces = useRead("kernel.admin.workspaces", {});
  const [most, setMost] = useState(100);
  /** Ids mean nothing to people. */
  const named = (text: string) =>
    text
      .split(" ")
      .map((id) => users.data?.find((u) => u.id === id)?.name ?? workspaces.data?.find((w) => w.id === id)?.name ?? id)
      .join(" ");
  return (
    <>
      <PageHeader title="Log" description="Who gave or took away access, and what super admins did. Kept for a year." />
      <Loaded of={log}>
        {(all) => (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Who</TableHead>
                  <TableHead>What</TableHead>
                  <TableHead>About</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {all.slice(0, most).map((e, i) => (
                  <TableRow key={i}>
                    <TableCell>{time(e.at)}</TableCell>
                    <TableCell>{e.by === null ? "Command line" : named(e.by)}</TableCell>
                    <TableCell>
                      <Text as="span" variant="mono">{e.what}</Text>
                    </TableCell>
                    <TableCell>{named(e.about)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {all.length > most ? (
              <Button variant="quiet" onClick={() => setMost(most + 200)}>
                Show more
              </Button>
            ) : null}
          </>
        )}
      </Loaded>
    </>
  );
}
