import { OpenRow, OpenRows } from "@twodb/blocks";
import { Calculator, CircleUser, Goal, HandCoins, ListFilter, Mail, ReceiptText, Settings, Target, TrendingUp, WalletCards } from "lucide-react";
import type { ReactNode } from "react";
import { useNavigate } from "react-router";
import { useFincal } from "../context.tsx";

const PLACES: { path: string; label: string; about: string; icon: ReactNode }[] = [
  { path: "/accounts", label: "Accounts", about: "Bank accounts, cards, wallets and cash", icon: <WalletCards /> },
  { path: "/suggestions", label: "Review", about: "Suggested transactions to accept or dismiss", icon: <ReceiptText /> },
  { path: "/budgets", label: "Budgets", about: "Monthly limits for each category", icon: <ListFilter /> },
  { path: "/envelopes", label: "Envelopes", about: "Money set aside to spend later", icon: <Mail /> },
  { path: "/goals", label: "Goals", about: "What you are saving for", icon: <Goal /> },
  { path: "/investments", label: "Investments", about: "Holdings and what they are worth", icon: <TrendingUp /> },
  { path: "/loans", label: "Loans", about: "Balances, payments and interest", icon: <HandCoins /> },
  { path: "/plans", label: "Financial plans", about: "Try a different future", icon: <Target /> },
  { path: "/calculators", label: "Calculators", about: "EMI, returns and other sums", icon: <Calculator /> },
  { path: "/settings", label: "Settings", about: "Categories, repeats and your preferences", icon: <Settings /> },
];

/** On a phone: everything of the sidebar that has no place of its own in the bottom navigation. */
export function MorePage({ links, openAccount }: { links?: { id: string; label: string; icon: ReactNode; onSelect: () => void }[]; openAccount?: () => void }) {
  const { base, start } = useFincal();
  const navigate = useNavigate();
  const go = (path: string) => void navigate(`${base}${path}${window.location.search}`);
  return <OpenRows label="More">
    {PLACES.map((place) => {
      const waiting = place.path === "/suggestions" ? start.waiting : 0;
      return <OpenRow key={place.path} media={place.icon} title={place.label} description={waiting ? `${waiting} waiting for you` : place.about} unread={!!waiting} onOpen={() => go(place.path)} />;
    })}
    {(links ?? []).map((link) => <OpenRow key={link.id} media={link.icon} title={link.label} description="Switch workspace, manage sync and account" onOpen={link.onSelect} />)}
    {!links && openAccount ? <OpenRow media={<CircleUser />} title="Workspaces and sync" description="Switch workspace, manage sync and account" onOpen={openAccount} /> : null}
  </OpenRows>;
}
