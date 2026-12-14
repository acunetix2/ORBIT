import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import App from "./app-shell/App";
import "@fontsource-variable/manrope/wght.css";
import "@fontsource-variable/space-grotesk/wght.css";
import "@fontsource-variable/jetbrains-mono/wght.css";
import "@fontsource/michroma/400.css";
import "./index.css";

// The floating mini bar loads this same page with ?mini=1 and renders only the strip.
const MiniBar = lazy(() => import("./modules/minibar/MiniBar"));
const mini = new URLSearchParams(window.location.search).has("mini");
// Desk mode in its own window (?desk=1): the ambient screen alone, no app frame.
const Desk = lazy(() => import("./modules/ambient/AmbientPage").then((m) => ({ default: m.AmbientScreen })));
const desk = new URLSearchParams(window.location.search).has("desk");
// The idle visualizer (?idlevis=1) and the desktop wave strip (?strip=1).
const IdleVis = lazy(() => import("./modules/media/AuxWindows").then((m) => ({ default: m.IdleVisualizer })));
const ChargePopup = lazy(() => import("./modules/battery-intelligence/ChargingAnimation").then((m) => ({ default: m.ChargingPopup })));
const Strip = lazy(() => import("./modules/media/AuxWindows").then((m) => ({ default: m.WaveStrip })));
const q = new URLSearchParams(window.location.search);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {mini ? (
      <Suspense fallback={null}>
        <MiniBar />
      </Suspense>
    ) : q.has("idlevis") ? (
      <Suspense fallback={null}>
        <IdleVis />
      </Suspense>
    ) : q.has("charge") ? (
      <Suspense fallback={null}>
        <ChargePopup />
      </Suspense>
    ) : q.has("strip") ? (
      <Suspense fallback={null}>
        <Strip />
      </Suspense>
    ) : desk ? (
      <Suspense fallback={null}>
        <Desk bare />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
);
