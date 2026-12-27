/** The page in the frame of `ParticleViewer`: only the screen, as it is in the app. `particle.html?id=<particle>#<path>` */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { particles } from "@twodb/blocks/particles";
import { ParticleScreen } from "./ParticleScreen";
import { applyTheme, storedTheme } from "./themes";
import "./styles.css";

const id = new URLSearchParams(window.location.search).get("id");
const particle = particles.find((p) => p.id === id);

// The switcher of the docs saves the theme, and other pages of the website are told.
applyTheme(storedTheme());
window.addEventListener("storage", () => applyTheme(storedTheme()));

if (particle) document.title = `${particle.name} · Particles`;
createRoot(document.getElementById("root")!).render(<StrictMode><ParticleScreen id={id} /></StrictMode>);
