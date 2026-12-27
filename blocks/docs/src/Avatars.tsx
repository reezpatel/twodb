import { Avatar } from "@twodb/blocks/atoms";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

export function AvatarsExample() {
 return (
  <AtomShowcase title="Avatars" description="Deterministic Blobatars with sizes, shapes, tones, and presence.">
   <AtomSection id="avatar-sizes" title="Avatar sizes" count={5}>
    <div className="flex flex-wrap items-end gap-x-6 gap-y-4 px-4 py-5">{(["xs", "sm", "md", "lg", "xl"] as const).map((size) => <div key={size} className="flex flex-col items-center gap-2"><Avatar name="Ada Lovelace" size={size} tone="ion" /><code className="typ-code">{size}</code></div>)}</div>
   </AtomSection>

   <div className="grid gap-6 lg:grid-cols-2">
    <AtomSection id="avatar-shapes" title="Shapes and tones" count={3}>
     <div className="flex flex-wrap items-center gap-4 px-4 py-5"><Avatar name="Ada Lovelace" tone="ion" /><Avatar name="Grace Hopper" tone="tritium" shape="square" /><Avatar name="Alan Turing" tone="materials" /></div>
    </AtomSection>
    <AtomSection id="avatar-status" title="Presence" count={4}>
     <div className="flex flex-wrap items-center gap-4 px-4 py-5"><Avatar name="Online" status="online" tone="ion" /><Avatar name="Away" status="away" tone="tritium" /><Avatar name="Busy" status="busy" tone="materials" /><Avatar name="Offline" status="offline" /></div>
    </AtomSection>
   </div>

   <AtomUsage label="Avatars" code={`<Avatar name="Ada Lovelace" status="online" />\n<Avatar name="Grace Hopper" shape="square" tone="tritium" />`} />
  </AtomShowcase>
 );
}

