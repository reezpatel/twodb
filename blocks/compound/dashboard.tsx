import * as React from "react";
import { BarChart, type Bar } from "../src/bar-chart";
import { Card, CardContent, CardHeader, CardTitle } from "../src/card";
import { Figure, Figures } from "../src/figures";
import { Grid, Stack } from "../src/layout";
import { Meter, type MeterProps } from "../src/meter";
import { PageHeader } from "../src/page-header";

export interface DashboardMetric {
  id: string;
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
}

export interface DashboardProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  metrics: DashboardMetric[];
  activity?: { label: string; bars: Bar[] };
  meters?: MeterProps[];
  children?: React.ReactNode;
}

/** A ready-to-use overview composed from page, metric, chart, and meter blocks. */
export function Dashboard({ title, description, actions, metrics, activity, meters = [], children }: DashboardProps) {
  return (
    <Stack gap="lg" data-slot="dashboard">
      <PageHeader title={title} description={description} actions={actions} />
      {metrics.length ? (
        <Figures aria-label="Overview metrics">
          {metrics.map((metric) => <Figure key={metric.id} label={metric.label} value={metric.value} hint={metric.hint} />)}
        </Figures>
      ) : null}
      {activity || meters.length ? (
        <Grid columns="split" gap="md" align="start">
          {activity ? <BarChart label={activity.label} bars={activity.bars} /> : null}
          {meters.length ? (
            <Card>
              <CardHeader><CardTitle>Usage</CardTitle></CardHeader>
              <CardContent>
                <Stack gap="lg">
                  {meters.map((meter) => <Meter key={meter.label} {...meter} />)}
                </Stack>
              </CardContent>
            </Card>
          ) : null}
        </Grid>
      ) : null}
      {children}
    </Stack>
  );
}

