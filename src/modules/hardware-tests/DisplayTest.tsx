// Screen quality and clarity: full-screen colour fields for dead/stuck pixels and backlight
// bleed, a gradient for banding, fine line patterns and text sizes for sharpness, and the real
// refresh rate measured from the display's own frame timing.
import { Maximize, MonitorCheck, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Badge, Button, Callout, Card, CardHeader } from "@/shared/ui";
import { Metric } from "./CameraTest";

const FIELDS = [
  { name: "Black", bg: "#000", hint: "Bright dots are stuck pixels. Glow at the edges is backlight bleed." },
  { name: "White", bg: "#fff", hint: "Dark dots are dead pixels. Grey smudges are dirt on the screen surface or pressure marks." },
  { name: "Red", bg: "#f00", hint: "Look for pixels that aren't red." },
  { name: "Green", bg: "#0f0", hint: "Look for pixels that aren't green." },
  { name: "Blue", bg: "#00f", hint: "Look for pixels that aren't blue." },
  { name: "Dark grey", bg: "#1e1e1e", hint: "Uneven patches show backlight unevenness (clouding)." },
  { name: "Gradient", bg: "linear-gradient(90deg,#000,#fff)", hint: "A smooth ramp. Visible steps or bands mean low colour depth or heavy compression." },
  { name: "Colour ramp", bg: "linear-gradient(90deg,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)", hint: "Colours should blend without hard steps." },
  { name: "Fine lines", bg: "repeating-linear-gradient(90deg,#fff 0 1px,#000 1px 2px)", hint: "Should look like an even grey from a distance; shimmer or moiré means scaling blur." },
];

function useRefreshRate() {
  const [hz, setHz] = useState<number | null>(null);
  useEffect(() => {
    let raf = 0;
    const samples: number[] = [];
    let last = 0;
    const tick = (t: number) => {
      if (last) samples.push(t - last);
      last = t;
      if (samples.length < 120) raf = requestAnimationFrame(tick);
      else {
        const sorted = samples.sort((a, b) => a - b);
        setHz(Math.round(1000 / sorted[Math.floor(sorted.length / 2)]));
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return hz;
}

export function DisplayTest() {
  const [field, setField] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const hz = useRefreshRate();
  const dpr = window.devicePixelRatio;

  const [hint, setHint] = useState(true);
  const close = () => {
    setField(null);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  };
  const open = (i: number) => {
    // Render the field first, then ask for full screen inside the same click.
    flushSync(() => setField(i));
    box.current?.requestFullscreen().catch(() => {
      /* Not allowed: the field still covers the window, and Esc or the close button exits. */
    });
  };
  useEffect(() => {
    const onFs = () => {
      if (!document.fullscreenElement) setField(null);
    };
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);
  useEffect(() => {
    if (field == null) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
      if (e.key === "ArrowRight" || e.key === " ") setField((f) => (f == null ? f : (f + 1) % FIELDS.length));
      if (e.key === "ArrowLeft") setField((f) => (f == null ? f : (f - 1 + FIELDS.length) % FIELDS.length));
    };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [field]);
  // Show the instructions for a few seconds on each colour, then get out of the way.
  useEffect(() => {
    if (field == null) return;
    setHint(true);
    const t = setTimeout(() => setHint(false), 3000);
    return () => clearTimeout(t);
  }, [field]);

  return (
    <div className="space-y-4">
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader icon={MonitorCheck} title="This display" />
          <div className="grid grid-cols-2 gap-4 px-5 pb-5 sm:grid-cols-4">
            <Metric label="Resolution" value={`${Math.round(screen.width * dpr)} × ${Math.round(screen.height * dpr)}`} sub={`${Math.round(dpr * 100)}% scale`} />
            <Metric label="Refresh rate" value={hz ? `${hz} Hz` : "Measuring…"} sub="measured" />
            <Metric label="Colour depth" value={`${screen.colorDepth}-bit`} sub={screen.colorDepth >= 30 ? "10-bit (HDR capable)" : "8-bit per channel"} />
            <Metric label="Colour gamut" value={matchMedia("(color-gamut: p3)").matches ? "Wide (P3)" : "Standard (sRGB)"} sub={matchMedia("(dynamic-range: high)").matches ? "HDR on" : "SDR"} />
          </div>
        </Card>
        <Card className="p-5">
          <div className="mb-3 text-[13px] font-semibold">Pixel and uniformity test</div>
          <p className="mb-3 text-xs text-fg-muted">Opens full screen. Click or press → to go to the next colour, Esc to finish. Look closely for dots that don't match.</p>
          <div className="mb-3 flex flex-wrap gap-1.5">
            {FIELDS.map((f, i) => (
              <button key={f.name} onClick={() => open(i)} title={f.name} className="size-8 rounded-md border border-line-strong" style={{ background: f.bg }} />
            ))}
          </div>
          <Button variant="primary" icon={Maximize} onClick={() => open(0)}>
            Start full-screen test
          </Button>
        </Card>
      </div>

      <Card className="p-5">
        <div className="mb-3 text-[13px] font-semibold">Clarity</div>
        <div className="grid gap-5 md:grid-cols-3">
          <div>
            <div className="mb-1.5 text-xs text-fg-muted">1-pixel lines (should be crisp, not grey mush)</div>
            <div className="h-20 rounded border border-line" style={{ background: "repeating-linear-gradient(90deg,#fff 0 1px,#000 1px 2px)", imageRendering: "pixelated", zoom: 1 / dpr }} />
          </div>
          <div>
            <div className="mb-1.5 text-xs text-fg-muted">Checkerboard</div>
            <div className="h-20 rounded border border-line" style={{ backgroundImage: "repeating-conic-gradient(#fff 0 25%,#000 0 50%)", backgroundSize: "2px 2px", zoom: 1 / dpr }} />
          </div>
          <div>
            <div className="mb-1.5 text-xs text-fg-muted">Smallest text you can read comfortably</div>
            {[8, 9, 10, 11, 12].map((px) => (
              <div key={px} className="leading-snug text-fg" style={{ fontSize: px }}>
                {px}px · The quick brown fox jumps over the lazy dog 0123456789
              </div>
            ))}
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Badge tone="info">Banding test: gradient tile</Badge>
          <Badge>Fingerprints and dust show up best on the white field</Badge>
        </div>
      </Card>
      <Callout tone="info" title="Cleaning the screen.">
        Turn the display off, then wipe gently with a dry microfibre cloth. For marks, dampen the cloth slightly with water: never spray liquid onto the screen or use glass cleaner.
      </Callout>

      <div
        ref={box}
        onClick={() => setField((f) => (f == null ? f : (f + 1) % FIELDS.length))}
        onMouseMove={() => setHint(true)}
        className={field == null ? "hidden" : `fixed inset-0 z-[1000] ${hint ? "cursor-default" : "cursor-none"}`}
        style={{ background: field != null ? FIELDS[field].bg : undefined }}
      >
        {field != null && (
          <>
            <button
              onClick={(e) => {
                e.stopPropagation();
                close();
              }}
              className={`absolute right-5 top-5 flex items-center gap-1.5 rounded-full bg-black/70 px-3.5 py-2 text-xs font-medium text-white transition-opacity duration-300 hover:bg-black/85 ${hint ? "opacity-100" : "opacity-0"}`}
            >
              <X className="size-3.5" /> Exit test (Esc)
            </button>
            <div
              className={`pointer-events-none absolute bottom-6 left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-4 py-1.5 text-xs text-white transition-opacity duration-300 ${hint ? "opacity-100" : "opacity-0"}`}
            >
              {field + 1}/{FIELDS.length} · {FIELDS[field].name}: {FIELDS[field].hint} · click or → next, ← back, Esc exit
            </div>
          </>
        )}
      </div>
    </div>
  );
}
