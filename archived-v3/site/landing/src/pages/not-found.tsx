import { Link } from "react-router";
import { Button, Container, Section, SectionHeading } from "@twodb/blocks";

export function NotFoundPage() {
  return (
    <Section grid padding="lg">
      <Container className="flex flex-col items-start gap-8">
        <SectionHeading
          eyebrow="Not found"
          title="That page isn't here."
          lede="It may have moved, or it never existed. The eighteen apps are all under Features."
        />
        <Button asChild variant="secondary">
          <Link to="/features">Browse the apps</Link>
        </Button>
      </Container>
    </Section>
  );
}
