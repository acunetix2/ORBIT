// Keyboard health: every key on a realistic layout lights green the first time it works, with a
// synthesized mechanical click. Keys are read only while this page is focused and nothing is
// stored or sent anywhere (this is not a key logger: no text is kept, only which keys worked).
import { RotateCcw, Volume2, VolumeX } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button, Callout, Card, cx } from "@/shared/ui";

interface K {
  code: string;
  label: string;
  sub?: string;
  /** Width in key units (1u = a letter key). */
  w?: number;
  /** Gap before this key, in units. */
  gap?: number;
  /** Tall keys (numpad Enter / +) occupy two rows; we draw a 1u stand-in for simplicity. */
}

const fn = (n: number): K => ({ code: `F${n}`, label: `F${n}` });
const ROWS: K[][] = [
  [{ code: "Escape", label: "Esc" }, { ...fn(1), gap: 0.5 }, fn(2), fn(3), fn(4), { ...fn(5), gap: 0.35 }, fn(6), fn(7), fn(8), { ...fn(9), gap: 0.35 }, fn(10), fn(11), fn(12), { code: "PrintScreen", label: "PrtSc", gap: 0.35 }, { code: "ScrollLock", label: "ScrLk" }, { code: "Pause", label: "Pause" }],
  [
    { code: "Backquote", label: "`", sub: "~" },
    { code: "Digit1", label: "1", sub: "!" },
    { code: "Digit2", label: "2", sub: "@" },
    { code: "Digit3", label: "3", sub: "#" },
    { code: "Digit4", label: "4", sub: "$" },
    { code: "Digit5", label: "5", sub: "%" },
    { code: "Digit6", label: "6", sub: "^" },
    { code: "Digit7", label: "7", sub: "&" },
    { code: "Digit8", label: "8", sub: "*" },
    { code: "Digit9", label: "9", sub: "(" },
    { code: "Digit0", label: "0", sub: ")" },
    { code: "Minus", label: "-", sub: "_" },
    { code: "Equal", label: "=", sub: "+" },
    { code: "Backspace", label: "Backspace", w: 2 },
    { code: "Insert", label: "Ins", gap: 0.35 },
    { code: "Home", label: "Home" },
    { code: "PageUp", label: "PgUp" },
  ],
  [
    { code: "Tab", label: "Tab", w: 1.5 },
    ..."QWERTYUIOP".split("").map((c) => ({ code: `Key${c}`, label: c })),
    { code: "BracketLeft", label: "[", sub: "{" },
    { code: "BracketRight", label: "]", sub: "}" },
    { code: "Backslash", label: "\\", sub: "|", w: 1.5 },
    { code: "Delete", label: "Del", gap: 0.35 },
    { code: "End", label: "End" },
    { code: "PageDown", label: "PgDn" },
  ],
  [
    { code: "CapsLock", label: "Caps Lock", w: 1.75 },
    ..."ASDFGHJKL".split("").map((c) => ({ code: `Key${c}`, label: c })),
    { code: "Semicolon", label: ";", sub: ":" },
    { code: "Quote", label: "'", sub: '"' },
    { code: "Enter", label: "Enter", w: 2.25 },
  ],
  [
    { code: "ShiftLeft", label: "Shift", w: 2.25 },
    ..."ZXCVBNM".split("").map((c) => ({ code: `Key${c}`, label: c })),
    { code: "Comma", label: ",", sub: "<" },
    { code: "Period", label: ".", sub: ">" },
    { code: "Slash", label: "/", sub: "?" },
    { code: "ShiftRight", label: "Shift", w: 2.75 },
    { code: "ArrowUp", label: "↑", gap: 1.35 },
  ],
  [
    { code: "ControlLeft", label: "Ctrl", w: 1.25 },
    { code: "MetaLeft", label: "Win", w: 1.25 },
    { code: "AltLeft", label: "Alt", w: 1.25 },
    { code: "Space", label: "", w: 6.25 },
    { code: "AltRight", label: "Alt", w: 1.25 },
    { code: "ContextMenu", label: "Menu", w: 1.25 },
    { code: "ControlRight", label: "Ctrl", w: 1.25 },
    { code: "ArrowLeft", label: "←", gap: 0.35 },
    { code: "ArrowDown", label: "↓" },
    { code: "ArrowRight", label: "→" },
  ],
];
const ALL = ROWS.flat();
/** Windows keeps these for itself; they may never reach an app. */
const RESERVED = new Set(["PrintScreen", "MetaLeft", "Pause", "ScrollLock"]);

/** A short mechanical "clack": a filtered noise transient plus a low body thump. */
function useClick() {
  const ctx = useRef<AudioContext | null>(null);
  const noise = useRef<AudioBuffer | null>(null);
  return useCallback((pitch = 1) => {
    const ac = (ctx.current ??= new AudioContext());
    if (!noise.current) {
      const b = ac.createBuffer(1, Math.floor(ac.sampleRate * 0.05), ac.sampleRate);
      const d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 4);
      noise.current = b;
    }
    const t = ac.currentTime;
    const src = ac.createBufferSource();
    src.buffer = noise.current;
    src.playbackRate.value = 0.9 + Math.random() * 0.2;
    const bp = ac.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 3200 * pitch;
    bp.Q.value = 0.9;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.55, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    src.connect(bp).connect(g).connect(ac.destination);
    src.start(t);
    const o = ac.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(190 * pitch, t);
    o.frequency.exponentialRampToValueAtTime(70, t + 0.04);
    const og = ac.createGain();
    og.gain.setValueAtTime(0.35, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
    o.connect(og).connect(ac.destination);
    o.start(t);
    o.stop(t + 0.07);
  }, []);
}

export function KeyboardTest() {
  const [tested, setTested] = useState<Map<string, number>>(new Map());
  const [down, setDown] = useState<Set<string>>(new Set());
  const [sound, setSound] = useState(true);
  const [last, setLast] = useState<{ code: string; key: string; at: number } | null>(null);
  const [extra, setExtra] = useState<Set<string>>(new Set());
  const click = useClick();
  const soundRef = useRef(sound);
  soundRef.current = sound;

  const press = useCallback(
    (code: string, key: string, repeat = false) => {
      if (!repeat && soundRef.current) click(code === "Space" || code.startsWith("Shift") || code === "Enter" || code === "Backspace" ? 0.75 : 1);
      setTested((m) => new Map(m).set(code, (m.get(code) ?? 0) + (repeat ? 0 : 1)));
      setLast({ code, key, at: Date.now() });
      if (!ALL.some((k) => k.code === code)) setExtra((s) => new Set(s).add(code));
    },
    [click],
  );

  useEffect(() => {
    // Capture phase: while testing, keys go to the tester, not ORBIT's shortcuts (Ctrl+K, Tab...).
    const kd = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input, textarea, [role=dialog]")) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const code = e.code || e.key;
      setDown((s) => new Set(s).add(code));
      press(code, e.key, e.repeat);
    };
    const ku = (e: KeyboardEvent) => {
      const code = e.code || e.key;
      setDown((s) => {
        const n = new Set(s);
        n.delete(code);
        return n;
      });
      // PrintScreen only sends keyup on Windows.
      if (code === "PrintScreen") press(code, e.key);
    };
    const blur = () => setDown(new Set());
    window.addEventListener("keydown", kd, true);
    window.addEventListener("keyup", ku, true);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", kd, true);
      window.removeEventListener("keyup", ku, true);
      window.removeEventListener("blur", blur);
    };
  }, [press]);

  const done = ALL.filter((k) => tested.has(k.code)).length;
  const testable = ALL.filter((k) => !RESERVED.has(k.code)).length;
  const pct = Math.round((ALL.filter((k) => tested.has(k.code) && !RESERVED.has(k.code)).length / testable) * 100);
  const U = 46; // px per key unit
  const width = Math.max(...ROWS.map((r) => r.reduce((a, k) => a + (k.w ?? 1) + (k.gap ?? 0), 0)));

  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-center gap-5 px-5 py-4">
        <div className="relative size-16">
          <svg viewBox="0 0 36 36" className="size-full -rotate-90">
            <circle cx="18" cy="18" r="15.5" fill="none" stroke="var(--orbit-line)" strokeWidth="3" />
            <circle cx="18" cy="18" r="15.5" fill="none" stroke="var(--orbit-accent)" strokeWidth="3" strokeDasharray={`${(pct / 100) * 97.4} 97.4`} strokeLinecap="round" style={{ transition: "stroke-dasharray 300ms" }} />
          </svg>
          <span className="tabular absolute inset-0 grid place-items-center text-[13px] font-semibold">{pct}%</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-semibold">
            {done} of {ALL.length} keys working
          </div>
          <div className="text-xs text-fg-muted">Press every key once. Each one turns green when Windows receives it. Keys that stay grey after pressing may be faulty or dirty.</div>
        </div>
        <div className="text-right text-xs text-fg-muted">
          Last key
          <div className="tabular font-mono text-[15px] text-fg">{last ? `${last.code}` : "-"}</div>
        </div>
        <Button size="sm" variant="ghost" icon={sound ? Volume2 : VolumeX} onClick={() => setSound((s) => !s)}>
          {sound ? "Sound on" : "Sound off"}
        </Button>
        <Button size="sm" icon={RotateCcw} onClick={() => (setTested(new Map()), setExtra(new Set()), setLast(null))}>
          Reset
        </Button>
      </Card>

      <div className="overflow-x-auto pb-2">
        {/* Keyboard chassis */}
        <div
          className="mx-auto rounded-[18px] border border-[#2b3531] p-4 shadow-[0_30px_60px_-30px_rgba(0,0,0,0.9),inset_0_1px_0_rgba(255,255,255,0.06)]"
          style={{ width: width * U + 34, background: "linear-gradient(180deg,#1b2320 0%,#121816 100%)" }}
        >
          <div className="mb-2 flex items-center justify-end gap-3 pr-1 text-[9px] tracking-widest text-fg-subtle uppercase">
            {["Num", "Caps", "Scroll"].map((l) => (
              <span key={l} className="flex items-center gap-1">
                <span className={cx("size-1.5 rounded-full", (l === "Caps" && down.has("CapsLock")) || tested.has(l === "Num" ? "NumLock" : l === "Caps" ? "CapsLock" : "ScrollLock") ? "bg-accent shadow-[0_0_6px_var(--orbit-accent)]" : "bg-[#2b3531]")} />
                {l}
              </span>
            ))}
          </div>
          <div className="space-y-[6px]">
            {ROWS.map((row, r) => (
              <div key={r} className={cx("flex", r === 0 && "mb-3")}>
                {row.map((k) => {
                  const ok = tested.has(k.code);
                  const isDown = down.has(k.code);
                  return (
                    <button
                      key={k.code}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setDown((s) => new Set(s).add(k.code));
                        press(k.code, k.label);
                      }}
                      onMouseUp={() =>
                        setDown((s) => {
                          const n = new Set(s);
                          n.delete(k.code);
                          return n;
                        })
                      }
                      onMouseLeave={() =>
                        setDown((s) => {
                          if (!s.has(k.code)) return s;
                          const n = new Set(s);
                          n.delete(k.code);
                          return n;
                        })
                      }
                      tabIndex={-1}
                      title={`${k.code}${tested.get(k.code) ? ` · pressed ${tested.get(k.code)}×` : ""}${RESERVED.has(k.code) ? " · Windows may keep this key for itself" : ""}`}
                      className="relative shrink-0 select-none"
                      style={{ width: (k.w ?? 1) * U - 6, height: U - 6, marginLeft: (k.gap ?? 0) * U, marginRight: 6 }}
                    >
                      {/* key well + cap */}
                      <span
                        className="absolute inset-0 rounded-[7px] transition-[transform,box-shadow,background] duration-75"
                        style={{
                          background: ok ? "linear-gradient(180deg,#43f08a,#1fb85a)" : "linear-gradient(180deg,#3a4642,#262f2c)",
                          boxShadow: isDown
                            ? "inset 0 1px 0 rgba(255,255,255,0.15), 0 0 0 rgba(0,0,0,0.6)"
                            : ok
                              ? "inset 0 1px 0 rgba(255,255,255,0.4), 0 3px 0 #0f6b33, 0 4px 10px rgba(46,224,111,0.35)"
                              : "inset 0 1px 0 rgba(255,255,255,0.12), 0 3px 0 #141a18, 0 4px 6px rgba(0,0,0,0.5)",
                          transform: isDown ? "translateY(3px)" : "translateY(0)",
                        }}
                      />
                      <span
                        className={cx("pointer-events-none absolute inset-0 flex flex-col items-start justify-between p-1.5 text-left leading-none transition-transform duration-75", ok ? "text-[#04210f]" : "text-[#cfd8d3]")}
                        style={{ transform: isDown ? "translateY(3px)" : undefined }}
                      >
                        <span className="text-[9px] opacity-70">{k.sub ?? ""}</span>
                        <span className={cx("font-medium", k.label.length > 3 ? "text-[10px]" : "text-[13px]")}>{k.label}</span>
                      </span>
                      {RESERVED.has(k.code) && !ok && <span className="pointer-events-none absolute top-1 right-1 size-1.5 rounded-full bg-medium" />}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Badge tone="accent">Green = working</Badge>
        <Badge tone="medium">Dot = Windows may keep this key (Win, PrtSc, Pause)</Badge>
        {extra.size > 0 && <Badge tone="info">Also detected: {[...extra].slice(0, 8).join(", ")}</Badge>}
      </div>
      <Callout tone="info" title="Private by design.">
        Keys are only read while this page is open and focused. ORBIT doesn't record what you type, and the results are cleared when you leave the page. Fn and media keys are often handled by the keyboard itself and can't be seen by apps.
      </Callout>
    </div>
  );
}
