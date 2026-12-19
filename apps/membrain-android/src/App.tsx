import { useState } from "react";
import { BottomNav, Toaster } from "@twodb/blocks";
import { LayoutDashboard, MessageSquare, UserRound } from "lucide-react";
import { AppProvider, useApp } from "./state/AppProvider";
import { SignInPage } from "./pages/SignInPage";
import { ChatPage } from "./pages/ChatPage";
import { AccountPage } from "./pages/AccountPage";
import { PlaceholderPage } from "./pages/PlaceholderPage";

type Tab = "chat" | "widgets" | "account";

export default function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}

function Shell() {
  const { booted, session, toasts, dismissToast } = useApp();
  const [tab, setTab] = useState<Tab>("chat");
  if (!booted) return null;
  if (!session) return <SignInPage />;
  return (
    <div className="flex h-full flex-col bg-paper">
      <main className="min-h-0 flex-1 overflow-y-auto">
        {tab === "chat" ? <ChatPage /> : null}
        {tab === "widgets" ? <PlaceholderPage title="Widgets" icon={<LayoutDashboard />} description="Widgets for this workspace will show up here." /> : null}
        {tab === "account" ? <AccountPage /> : null}
      </main>
      <BottomNav
        showLabels={false}
        tone="elevated"
        activeId={tab}
        onSelect={(id) => setTab(id as Tab)}
        items={[
          { id: "chat", label: "Chat", icon: <MessageSquare /> },
          { id: "widgets", label: "Widgets", icon: <LayoutDashboard /> },
          { id: "account", label: "Account", icon: <UserRound /> },
        ]}
      />
      <Toaster toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
