import { useState } from "react";
import { Button, Stack, Tabs, TabsContent, TabsList, TabsTrigger } from "@twodb/blocks/atoms";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const tabItems = [{ value: "overview", label: "Overview" }, { value: "activity", label: "Activity" }, { value: "settings", label: "Settings" }];
const projectItems = ["Overview", "Activity", "Deployments", "Analytics", "Members", "Environments", "Integrations", "Usage", "Settings"].map((label) => ({ value: label.toLowerCase(), label }));

export function TabsExample() {
 const [value, setValue] = useState("overview");
 const [project, setProject] = useState("overview");
 return <AtomShowcase title="Tabs" description="Switch between related views with a moving indicator and a tab list that stays usable in narrow spaces.">
  <AtomSection id="tabs-variants" title="Variants" count={3} description="The indicator glides between selections without moving the tabs themselves.">
   <Stack gap="lg" className="px-4 py-5">{(["underline", "pills", "outline"] as const).map((variant) => <Stack key={variant} gap="sm"><p className="typ-caption-strong">{variant}</p><Tabs label={`${variant} tabs`} variant={variant} value={value} onValueChange={setValue} items={tabItems} /></Stack>)}</Stack>
  </AtomSection>
  <AtomSection id="tabs-overflow" title="Scrollable tab list" description="Narrow this example or select a later tab. Edge fades and arrows appear only when the list overflows; selection and focus reveal the tab automatically.">
   <div className="max-w-md px-4 py-5">
    <Tabs label="Project sections" variant="pills" value={project} onValueChange={setProject} items={projectItems} />
    <Stack direction="row" gap="xs" className="mt-4"><Button variant="outline" size="sm" onClick={() => setProject("settings")}>Select Settings</Button><Button variant="ghost" size="sm" onClick={() => setProject("overview")}>Back to Overview</Button></Stack>
   </div>
  </AtomSection>
  <AtomSection id="tabs-keyboard" title="Keyboard and uncontrolled usage" description="Arrow keys move and select, Home chooses the first tab, and End chooses the last. The disabled item is skipped.">
   <div className="px-4 py-5"><Tabs label="Notification tabs" defaultValue="email" items={[{ value: "email", label: "Email" }, { value: "push", label: "Push" }, { value: "sms", label: "SMS", disabled: true }, { value: "slack", label: "Slack" }]} /></div>
  </AtomSection>
  <AtomSection id="tabs-compound" title="Compound composition" description="TabsList, TabsTrigger, and TabsContent compose the same behavior when panels belong with the tabs.">
   <div className="px-4 py-5"><Tabs label="Account views" defaultValue="profile"><TabsList><TabsTrigger value="profile">Profile</TabsTrigger><TabsTrigger value="security">Security</TabsTrigger><TabsTrigger value="sessions">Sessions</TabsTrigger></TabsList><TabsContent value="profile"><p className="typ-body">Your name, avatar, and public profile.</p></TabsContent><TabsContent value="security"><p className="typ-body">Passwords, passkeys, and two-step verification.</p></TabsContent><TabsContent value="sessions"><p className="typ-body">Devices currently signed in to this account.</p></TabsContent></Tabs></div>
  </AtomSection>
  <AtomSection id="tabs-selected" title="Current selection"><p className="typ-body-muted px-4 py-5">The {value} tab is selected.</p></AtomSection>
  <AtomUsage label="Tabs" code={`<Tabs\n  label="Workspace views"\n  items={[\n    { value: "overview", label: "Overview" },\n    { value: "activity", label: "Activity" },\n    { value: "settings", label: "Settings" },\n  ]}\n  value={value}\n  onValueChange={setValue}\n  variant="underline"\n/>\n\n// Or let Tabs hold the selection.\n<Tabs label="Workspace views" defaultValue="overview" items={items} />`} />
 </AtomShowcase>;
}

