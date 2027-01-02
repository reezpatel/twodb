import { Header } from "../parts/Header.tsx";
import { Nothing } from "../parts/show.tsx";

/** Where Finora, the AI agent of Fincal, will be. */
export function FinoraPage() {
  return <>
    <Header title="Finora" />
    <Nothing title="Finora is coming soon" description="You will be able to ask about your money and get help with Fincal here." />
  </>;
}
