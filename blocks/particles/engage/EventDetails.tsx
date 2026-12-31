import { Pencil, Trash2 } from "lucide-react";
import { Avatar, Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Fact, Facts, Row, Rows, Spacer, Stack, Text } from "../../src";
import { timedEvents } from "./mock";
import type { ScreenProps } from "./types";

export function EventDetails({ query, setQuery, openDialog }: ScreenProps) {
  const id = query.get("event");
  if (!id) return null;
  const event = timedEvents.find((e) => e.id === id) ?? timedEvents.find((e) => e.id === "launch-call")!;
  return <Dialog open onOpenChange={() => setQuery({ event: null })}><DialogContent size="md" scroll="body"><DialogHeader><DialogTitle>{event.title}</DialogTitle><DialogDescription>Thursday, 7 January · {event.time}</DialogDescription></DialogHeader><Stack gap="md"><Facts label="Event details"><Fact name="When">Thursday, 7 January 2027<br />{event.time} · Europe/Copenhagen</Fact><Fact name="Calendar">North Studio</Fact>{event.place ? <Fact name="Location">{event.place}</Fact> : null}<Fact name="Reminder">10 minutes before</Fact></Facts><Stack gap="sm"><Text type="body-bold">Guests</Text><Rows><Row media={<Avatar name="Maya Chen" size="sm" />} title="Maya Chen" description="Organiser · accepted" /><Row media={<Avatar name="Alex Morgan" size="sm" />} title="Alex Morgan" description="Accepted" /><Row media={<Avatar name="Theo Martin" size="sm" />} title="Theo Martin" description="No answer yet" /></Rows></Stack><Text variant="muted">Review the launch checklist, open questions and ownership before Thursday’s release.</Text></Stack><DialogFooter><Button variant="ghost" onClick={() => openDialog("delete-event")}><Trash2 />Delete</Button><Spacer /><Button variant="secondary" onClick={() => setQuery({ event: null })}>Close</Button><Button onClick={() => openDialog("edit-event")}><Pencil />Edit</Button></DialogFooter></DialogContent></Dialog>;
}

