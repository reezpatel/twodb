import { Bot } from "lucide-react";
import { ActivityList, CommentComposer, CommentList, CommentThread, Button } from "@twodb/blocks/atoms";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const nothing = () => {};

export function CommentThreadExample() {
  return (
    <AtomShowcase title="Comment thread" description="A comment and what was answered in one card, and the box for a new one. A resolved one is a single line.">
      <AtomSection id="thread-open" title="Open and resolved">
        <div className="max-w-md p-4">
          <CommentList label="Comments">
            <CommentThread comment={{ id: "1", name: "Mira Sen", time: "1 h ago", text: "What happens if the refresh fails too?" }} replies={[{ id: "2", name: "Layers agent", agent: true, time: "50 min ago", text: "Then they sign in again. I drew it." }]} about={{ label: "Signing in › Auth", onOpen: nothing }} onResolve={nothing} onReply={nothing} me="Asha Rao" />
            <CommentThread comment={{ id: "3", name: "Asha Rao", time: "yesterday", text: "Name the lanes by role, not by person." }} replies={[{ id: "4", name: "Layers agent", agent: true, time: "yesterday", text: "Done." }]} resolved onResolve={nothing} />
          </CommentList>
        </div>
      </AtomSection>
      <AtomSection id="thread-new" title="New comment">
        <div className="max-w-md p-4">
          <CommentComposer onSubmit={nothing} />
        </div>
      </AtomSection>
      <AtomUsage label="CommentThread" code={`<CommentThread comment={comment} replies={replies} onResolve={resolve} onReply={reply} />`} />
    </AtomShowcase>
  );
}

export function ActivityListExample() {
  return (
    <AtomShowcase title="Activity list" description="What was done, by day, on a line from the newest to the oldest.">
      <AtomSection id="activity" title="Two days">
        <div className="max-w-md p-4">
          <ActivityList
            label="Changes"
            groups={[
              { label: "Today", entries: [{ id: "1", media: <Bot className="size-4" />, who: "Layers agent", did: "added a cache", time: "2 min ago", forWhom: "for Asha Rao", details: [{ id: "a", title: "How a page reaches the reader", kind: "changed", note: "1 new part" }, { id: "b", title: "Signing in", kind: "added" }], action: <Button size="sm" variant="outline">Undo</Button> }] },
              { label: "Yesterday", entries: [{ id: "2", media: <Bot className="size-4" />, who: "Claude Code", did: "deleted the old flow", time: "16:20", undone: true, details: [{ id: "c", title: "Old flow", kind: "deleted" }] }] },
            ]}
          />
        </div>
      </AtomSection>
      <AtomUsage label="ActivityList" code={`<ActivityList label="Changes" groups={[{ label: "Today", entries }]} />`} />
    </AtomShowcase>
  );
}
