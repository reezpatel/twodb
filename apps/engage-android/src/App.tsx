import { BottomNav, Toaster } from "@twodb/blocks";
import { CalendarDays, ContactRound, Mail, MessageSquare } from "lucide-react";
import { AppProvider, useApp, type Tab } from "./state/AppProvider";
import { SignInPage } from "./pages/SignInPage";
import { MessagesPage } from "./pages/MessagesPage";
import { PlaceholderPage } from "./pages/PlaceholderPage";
import { useSmsStatus } from "./hooks/useSms";

export default function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}

function Shell() {
  const { booted, session, tab, setTab, toasts, dismissToast } = useApp();
  const { status } = useSmsStatus();
  if (!booted) return null;
  if (!session) return <SignInPage />;
  const waiting = status ? status.pending + status.failed : 0;
  return (
    <div className="flex h-full flex-col bg-paper">
      <main className="min-h-0 flex-1 overflow-y-auto">
        {tab === "messages" ? <MessagesPage /> : null}
        {tab === "mail" ? <PlaceholderPage title="Mail" icon={<Mail />} /> : null}
        {tab === "calendar" ? <PlaceholderPage title="Calendar" icon={<CalendarDays />} /> : null}
        {tab === "contacts" ? <PlaceholderPage title="Contacts" icon={<ContactRound />} /> : null}
      </main>
      <BottomNav
        showLabels={false}
        tone="elevated"
        activeId={tab}
        onSelect={(id) => setTab(id as Tab)}
        items={[
          { id: "mail", label: "Mail", icon: <Mail /> },
          { id: "calendar", label: "Calendar", icon: <CalendarDays /> },
          { id: "messages", label: "Messages", icon: <MessageSquare />, badge: waiting || undefined },
          { id: "contacts", label: "Contacts", icon: <ContactRound /> },
        ]}
      />
      <Toaster toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
