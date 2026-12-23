import * as React from "react";
import { Card, CardContent } from "./card";
import { Text } from "./text";

export interface CenteredPageProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  children?: React.ReactNode;
}

/** One card in the middle of the screen, e.g. for signing in. */
function CenteredPage({ title, description, children }: CenteredPageProps) {
  return (
    <main data-slot="centered-page" className="flex min-h-full items-center justify-center bg-paper p-4">
      <div className="w-full max-w-sm">
        <Card>
          <CardContent>
            <div className="mb-4 flex flex-col gap-1">
              <Text as="h1" variant="title">
                {title}
              </Text>
              {description ? <Text variant="muted">{description}</Text> : null}
            </div>
            {children}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}

export { CenteredPage };
