import { EyeOff, FolderOpen, Globe2, Lock, ShieldAlert, ShieldCheck, ShieldQuestion, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AppIcon } from "@/shared/AppIcon";
import { api } from "@/shared/api";
import { useAsync } from "@/shared/hooks";
import type { FlowConn, FlowRisk } from "@/shared/types";
import { Badge, Callout, cx, ErrorState, LoadingBlock, SearchInput, Select } from "@/shared/ui";

export const RISK: Record<FlowRisk, { label: string; cssVar: string; tone: "accent" | "info" | "medium" | "critical"; icon: typeof ShieldCheck; hint: string }> = {
  trusted: { label: "Trusted", cssVar: "--orbit-accent", tone: "accent", icon: ShieldCheck, hint: "Signed program talking to an identified destination." },
  normal: { label: "Normal", cssVar: "--orbit-info", tone: "info", icon: Globe2, hint: "Nothing stands out." },
  unusual: { label: "Unusual", cssVar: "--orbit-medium", tone: "medium", icon: ShieldQuestion, hint: "Worth a look: unsigned program, odd port or plain HTTP." },
  suspicious: { label: "Suspicious", cssVar: "--orbit-critical", tone: "critical", icon: ShieldAlert, hint: "Matches a pattern often seen in malware. Not proof." },
};
const ORDER: FlowRisk[] = ["suspicious", "unusual", "normal", "trusted"];
const rank = (r: FlowRisk) => ORDER.indexOf(r);
const worst = (a: FlowRisk, b: FlowRisk) => (rank(a) < rank(b) ? a : b);

const destOf = (c: FlowConn) => c.org ?? c.host ?? (c.scope === "private" ? "Local network" : c.scope === "multicast" ? "Multicast" : c.remoteAddr);

interface Node {
  key: string;
  label: string;
  col: 0 | 1 | 2;
  count: number;
  risk: FlowRisk;
  exe?: string | null;
  x: number;
  y: number;
}

const MAX_PER_COL = 9;

function layout(conns: FlowConn[], w: number, h: number) {
  const cols: Map<string, Node>[] = [new Map(), new Map(), new Map()];
  const keyOf = (c: FlowConn): [string, string, string] => [c.app, c.service, destOf(c)];
  const add = (col: 0 | 1 | 2, key: string, c: FlowConn) => {
    const n = cols[col].get(key);
    if (n) {
      n.count++;
      n.risk = worst(n.risk, c.risk);
    } else cols[col].set(key, { key, label: key, col, count: 1, risk: c.risk, exe: col === 0 ? c.exePath : undefined, x: 0, y: 0 });
  };
  for (const c of conns) keyOf(c).forEach((k, i) => add(i as 0 | 1 | 2, k, c));
  // Keep the busiest (and every risky) node per column; fold the rest into "Other".
  const kept = cols.map((m, i) => {
    const all = [...m.values()].sort((a, b) => rank(a.risk) - rank(b.risk) || b.count - a.count);
    if (all.length <= MAX_PER_COL) return all;
    const keep = all.slice(0, MAX_PER_COL - 1);
    const rest = all.slice(MAX_PER_COL - 1);
    const other: Node = { key: `__other${i}`, label: `${rest.length} more`, col: i as 0 | 1 | 2, count: rest.reduce((s, n) => s + n.count, 0), risk: rest.reduce<FlowRisk>((r, n) => worst(r, n.risk), "trusted"), x: 0, y: 0 };
    return [...keep, other];
  });
  const xs = [w * 0.15, w * 0.5, w * 0.85];
  kept.forEach((list, i) => {
    list.sort((a, b) => b.count - a.count);
    const top = 34; // below the column headings
    const gap = (h - top - 8) / list.length;
    list.forEach((n, k) => {
      n.x = xs[i];
      n.y = top + gap * (k + 0.5);
    });
  });
  const find = (col: number, key: string) => kept[col].find((n) => n.key === key) ?? kept[col].find((n) => n.key.startsWith("__other"))!;
  const paths = conns.map((c) => {
    const [a, s, d] = keyOf(c);
    return { conn: c, nodes: [find(0, a), find(1, s), find(2, d)] as const };
  });
  // Aggregated links for the static layer.
  const links = new Map<string, { from: Node; to: Node; count: number; risk: FlowRisk }>();
  for (const p of paths) {
    for (const [from, to] of [[p.nodes[0], p.nodes[1]], [p.nodes[1], p.nodes[2]]] as const) {
      const k = `${from.col}:${from.key}>${to.key}`;
      const l = links.get(k);
      if (l) {
        l.count++;
        l.risk = worst(l.risk, p.conn.risk);
      } else links.set(k, { from, to, count: 1, risk: p.conn.risk });
    }
  }
  return { nodes: kept.flat(), paths, links: [...links.values()] };
}

function bez(x1: number, y1: number, x2: number, y2: number, t: number) {
  const mx = (x2 - x1) / 2;
  const u = 1 - t;
  const x = u * u * u * x1 + 3 * u * u * t * (x1 + mx) + 3 * u * t * t * (x2 - mx) + t * t * t * x2;
  const y = u * u * u * y1 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y2;
  return [x, y] as const;
}

/**
 * Animated view of live connections: programs on the left, the service they use in the
 * middle, where they connect on the right. Each moving dot is one connection, coloured by
 * ORBIT's rating. Dot density reflects connection count, not bytes: ORBIT doesn't read traffic.
 */
export function NetworkFlow({ compact = false, onOpen }: { compact?: boolean; onOpen?: () => void }) {
  const flows = useAsync(() => api.networkFlows(), [], compact ? 8000 : 5000);
  const [risks, setRisks] = useState<Set<FlowRisk>>(new Set(ORDER));
  const [proto, setProto] = useState("all");
  const [scope, setScope] = useState("public");
  const [query, setQuery] = useState("");
  const [focus, setFocus] = useState<{ col: number; key: string } | null>(null);
  const [sel, setSel] = useState<FlowConn | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 800, h: compact ? 240 : 420 });

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.max(320, e.contentRect.width), h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const all = flows.data?.conns ?? [];
  const q = query.trim().toLowerCase();
  const shown = useMemo(
    () =>
      all.filter(
        (c) =>
          risks.has(c.risk) &&
          (proto === "all" || c.protocol === proto) &&
          (scope === "all" || (scope === "public" ? c.scope === "public" : c.scope !== "public")) &&
          (!q || [c.app, c.host, c.org, c.remoteAddr, c.service, String(c.remotePort)].some((v) => v?.toLowerCase().includes(q))),
      ),
    [all, risks, proto, scope, q],
  );
  const g = useMemo(() => layout(shown, size.w, size.h), [shown, size.w, size.h]);
  const inFocus = (p: (typeof g.paths)[number]) => !focus || p.nodes[focus.col]?.key === focus.key;

  // Particle animation on a canvas above the static links.
  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dpr = window.devicePixelRatio || 1;
    cv.width = size.w * dpr;
    cv.height = size.h * dpr;
    const ctx = cv.getContext("2d")!;
    ctx.scale(dpr, dpr);
    const css = getComputedStyle(cv);
    const color: Record<FlowRisk, string> = Object.fromEntries(ORDER.map((r) => [r, css.getPropertyValue(RISK[r].cssVar).trim() || "#888"])) as Record<FlowRisk, string>;
    const active = g.paths.filter(inFocus);
    // Each particle travels app -> service -> destination (outbound) or back (inbound, smaller).
    type P = { i: number; t: number; speed: number; back: boolean };
    const parts: P[] = [];
    const seed = (n: number) => {
      for (let k = 0; k < n && parts.length < 700; k++) {
        const i = Math.floor(Math.random() * active.length);
        parts.push({ i, t: 0, speed: 0.22 + Math.random() * 0.18, back: Math.random() < 0.4 });
      }
    };
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    const rate = Math.min(60, 6 + active.length * 1.2); // particles per second
    const draw = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      ctx.clearRect(0, 0, size.w, size.h);
      if (active.length) {
        acc += dt * rate;
        const n = Math.floor(acc);
        acc -= n;
        seed(n);
      }
      for (let k = parts.length - 1; k >= 0; k--) {
        const p = parts[k];
        p.t += dt * p.speed;
        if (p.t >= 1) {
          parts.splice(k, 1);
          continue;
        }
        const path = active[p.i];
        if (!path) continue;
        const [a, s, d] = path.nodes;
        const tt = p.back ? 1 - p.t : p.t;
        const [x, y] = tt < 0.5 ? bez(a.x, a.y, s.x, s.y, tt * 2) : bez(s.x, s.y, d.x, d.y, tt * 2 - 1);
        const c = color[path.conn.risk];
        const r = p.back ? 1.6 : 2.4;
        ctx.globalAlpha = Math.sin(Math.PI * p.t) * 0.9 + 0.1;
        ctx.shadowColor = c;
        ctx.shadowBlur = path.conn.risk === "suspicious" ? 14 : 8;
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;
      if (!reduce) raf = requestAnimationFrame(draw);
    };
    if (reduce) {
      // A single still frame: one dot per connection halfway along its path.
      active.forEach((_, i) => parts.push({ i, t: 0.25 + (i % 5) * 0.12, speed: 0, back: false }));
      draw(performance.now());
    } else raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g, size.w, size.h, focus]);

  const counts = flows.data?.counts;
  const toggle = (r: FlowRisk) =>
    setRisks((s) => {
      const n = new Set(s);
      if (n.has(r)) n.delete(r);
      else n.add(r);
      return n.size ? n : new Set(ORDER);
    });

  if (flows.error && !flows.data) return <ErrorState error={flows.error} onRetry={flows.reload} />;

  return (
    <div className={cx("flex min-h-0 flex-1 flex-col", !compact && "p-4")}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {ORDER.map((r) => {
          const R = RISK[r];
          const on = risks.has(r);
          return (
            <button
              key={r}
              onClick={() => toggle(r)}
              title={R.hint}
              aria-pressed={on}
              className={cx("inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs transition", on ? "border-line-strong bg-bg-sunken text-fg" : "border-line text-fg-subtle opacity-55")}
            >
              <span className="size-2 rounded-full" style={{ background: `var(${R.cssVar})`, boxShadow: on ? `0 0 8px var(${R.cssVar})` : undefined }} />
              {R.label}
              <span className="tabular text-fg-muted">{counts?.[r] ?? "…"}</span>
            </button>
          );
        })}
        {!compact && (
          <div className="ml-auto flex items-center gap-2">
            <SearchInput value={query} onChange={setQuery} placeholder="App, host, port, service…" className="w-56" />
            <Select label="Protocol" value={proto} onChange={(e) => setProto(e.target.value)}>
              <option value="all">TCP and UDP</option>
              <option value="TCP">TCP only</option>
              <option value="UDP">UDP only</option>
            </Select>
            <Select label="Destination" value={scope} onChange={(e) => setScope(e.target.value)}>
              <option value="public">Internet</option>
              <option value="local">Local network</option>
              <option value="all">Everywhere</option>
            </Select>
          </div>
        )}
        {compact && onOpen && (
          <button onClick={onOpen} className="ml-auto text-[13px] text-accent hover:underline">
            Open live flow
          </button>
        )}
      </div>

      <div className={cx("flex min-h-0 gap-4", compact ? "" : "flex-1")}>
        <div className="flex min-w-0 flex-1 flex-col">
          <div ref={box} className="relative overflow-hidden rounded-lg border border-line bg-bg-sunken" style={{ height: compact ? 240 : "min(52vh, 460px)", minHeight: compact ? undefined : 300, backgroundImage: "radial-gradient(circle at 1px 1px, color-mix(in srgb, var(--orbit-fg-subtle) 22%, transparent) 1px, transparent 0)", backgroundSize: "22px 22px" }}>
            {!flows.data ? (
              <div className="p-4">
                <LoadingBlock rows={5} />
              </div>
            ) : (
              <>
                <div className="pointer-events-none absolute inset-x-0 top-1.5 flex text-[10px] tracking-wider text-fg-subtle uppercase">
                  <span className="w-[30%] text-center">Program</span>
                  <span className="w-[40%] text-center">Service</span>
                  <span className="w-[30%] text-center">Destination</span>
                </div>
                <svg className="absolute inset-0" width={size.w} height={size.h} aria-hidden>
                  {g.links.map((l, i) => {
                    const dim = focus && !(l.from.key === focus.key && l.from.col === focus.col) && !(l.to.key === focus.key && l.to.col === focus.col) && !g.paths.some((p) => inFocus(p) && p.nodes.includes(l.from) && p.nodes.includes(l.to));
                    const mx = (l.to.x - l.from.x) / 2;
                    return (
                      <path
                        key={i}
                        d={`M${l.from.x},${l.from.y} C${l.from.x + mx},${l.from.y} ${l.to.x - mx},${l.to.y} ${l.to.x},${l.to.y}`}
                        fill="none"
                        stroke={`var(${RISK[l.risk].cssVar})`}
                        strokeOpacity={dim ? 0.05 : 0.22}
                        strokeWidth={Math.min(10, 1.2 + Math.sqrt(l.count) * 1.6)}
                        strokeLinecap="round"
                        style={{ transition: "stroke-opacity 200ms" }}
                      />
                    );
                  })}
                </svg>
                <canvas ref={canvas} className="pointer-events-none absolute inset-0" style={{ width: size.w, height: size.h }} aria-hidden />
                {g.nodes.map((n) => {
                  const on = focus?.col === n.col && focus.key === n.key;
                  const dim = focus && !on && !g.paths.some((p) => inFocus(p) && p.nodes[n.col] === n);
                  return (
                    <button
                      key={`${n.col}:${n.key}`}
                      onClick={() => setFocus(on || n.key.startsWith("__other") ? null : { col: n.col, key: n.key })}
                      title={`${n.label}: ${n.count} connection${n.count === 1 ? "" : "s"} (${RISK[n.risk].label.toLowerCase()})`}
                      className={cx(
                        "absolute flex max-w-[26%] -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 rounded-full border bg-bg-raised/90 px-2.5 py-0.5 text-[11.5px] whitespace-nowrap shadow-sm backdrop-blur transition-[top,left,opacity] duration-500",
                        on ? "border-fg/50" : "border-line-strong hover:border-fg/30",
                        dim && "opacity-30",
                      )}
                      style={{ left: n.x, top: n.y, boxShadow: n.risk === "suspicious" || n.risk === "unusual" ? `0 0 0 1px var(${RISK[n.risk].cssVar}), 0 0 12px color-mix(in srgb, var(${RISK[n.risk].cssVar}) 45%, transparent)` : undefined }}
                    >
                      {n.col === 0 && <AppIcon path={n.exe} size={14} />}
                      <span className="size-1.5 shrink-0 rounded-full" style={{ background: `var(${RISK[n.risk].cssVar})` }} />
                      <span className="truncate">{n.col === 1 ? n.label.replace(/ \(.*\)$/, "") : n.label}</span>
                      <span className="tabular text-fg-subtle">{n.count}</span>
                    </button>
                  );
                })}
                {shown.length === 0 && <div className="absolute inset-0 grid place-items-center text-[13px] text-fg-muted">No connections match these filters right now.</div>}
              </>
            )}
          </div>
          <div className="mt-2 flex items-center gap-1.5 text-[11px] text-fg-subtle">
            <EyeOff className="size-3.5" aria-hidden />
            Live connections. Contents are never read.
            {focus && (
              <button className="ml-auto text-accent hover:underline" onClick={() => setFocus(null)}>
                Clear focus
              </button>
            )}
          </div>
        </div>
        {!compact && <ConnList conns={shown.filter((c) => g.paths.some((p) => p.conn === c && inFocus(p)))} sel={sel} onSel={setSel} />}
      </div>
      {!compact && sel && <FlowDetail c={sel} onClose={() => setSel(null)} />}
    </div>
  );
}

function ConnList({ conns, sel, onSel }: { conns: FlowConn[]; sel: FlowConn | null; onSel: (c: FlowConn) => void }) {
  const sorted = [...conns].sort((a, b) => rank(a.risk) - rank(b.risk) || a.app.localeCompare(b.app));
  return (
    <div className="flex w-[340px] shrink-0 flex-col overflow-hidden rounded-lg border border-line">
      <div className="border-b border-line px-3 py-2 text-xs text-fg-muted">
        {conns.length} connection{conns.length === 1 ? "" : "s"}, riskiest first
      </div>
      <ul className="min-h-0 flex-1 divide-y divide-line/60 overflow-y-auto" style={{ maxHeight: "min(52vh, 460px)" }}>
        {sorted.map((c) => (
          <li key={c.id}>
            <button onClick={() => onSel(c)} className={cx("flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-bg-sunken", sel?.id === c.id && "bg-bg-sunken")}>
              <span className="h-8 w-1 shrink-0 rounded-full" style={{ background: `var(${RISK[c.risk].cssVar})` }} />
              <AppIcon path={c.exePath} size={16} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px]">
                  {c.app} <span className="text-fg-subtle">→</span> {destOf(c)}
                </div>
                <div className="truncate text-[11px] text-fg-subtle">
                  {c.service} · {c.protocol} · {c.remoteAddr}
                </div>
              </div>
              {(c.remotePort === 443 || c.remotePort === 853 || c.remotePort === 993) && <Lock className="size-3.5 shrink-0 text-fg-subtle" aria-label="Encrypted" />}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function FlowDetail({ c, onClose }: { c: FlowConn; onClose: () => void }) {
  const R = RISK[c.risk];
  return (
    <div className="mt-4 rounded-lg border border-line p-4" style={{ borderLeft: `3px solid var(${R.cssVar})` }}>
      <div className="flex items-start gap-3">
        <AppIcon path={c.exePath} size={28} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[15px] font-semibold">{c.app}</h3>
            <Badge tone={R.tone} icon={R.icon}>
              {R.label}
            </Badge>
            <span className="text-[13px] text-fg-muted">
              → {c.host ?? c.remoteAddr}
              {c.remotePort != null ? `:${c.remotePort}` : ""}
            </span>
          </div>
          <div className="mt-0.5 truncate text-xs text-fg-subtle">{c.exePath ?? "Program location hidden by Windows (run ORBIT as administrator to see it)."}</div>
        </div>
        {c.exePath && (
          <button onClick={() => void api.revealPath(c.exePath!)} className="inline-flex items-center gap-1 text-xs text-accent hover:underline">
            <FolderOpen className="size-3.5" aria-hidden /> Show in Explorer
          </button>
        )}
        <button onClick={onClose} aria-label="Close details" className="rounded p-1 text-fg-subtle hover:bg-bg-sunken">
          <X className="size-4" />
        </button>
      </div>
      <div className="mt-3 grid gap-4 md:grid-cols-[1.3fr_1fr]">
        <div>
          <div className="mb-1 text-xs font-medium text-fg-muted">Why ORBIT rates it {R.label.toLowerCase()}</div>
          <ul className="space-y-1 text-[13px]">
            {c.reasons.map((r, i) => (
              <li key={i} className="flex gap-2">
                <span className="mt-1.5 size-1.5 shrink-0 rounded-full" style={{ background: `var(${R.cssVar})` }} />
                {r}
              </li>
            ))}
          </ul>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12.5px]">
          <dt className="text-fg-subtle">What is sent</dt>
          <dd>{c.service}{c.remotePort === 443 || c.remotePort === 853 ? " (contents encrypted)" : ""}</dd>
          <dt className="text-fg-subtle">Publisher</dt>
          <dd>{c.signature === "Valid" ? c.signer ?? "Signed" : c.signature === "NotSigned" ? "Not signed" : c.signature ? `Signature: ${c.signature}` : "Unknown"}</dd>
          <dt className="text-fg-subtle">Destination</dt>
          <dd className="break-all">
            {c.org ? `${c.org} · ` : ""}
            {c.host ?? "no public name"} ({c.remoteAddr})
          </dd>
          <dt className="text-fg-subtle">Connection</dt>
          <dd>
            {c.protocol} {c.state.toLowerCase()} · local port {c.localPort}
            {c.pid != null ? ` · PID ${c.pid}` : ""}
          </dd>
        </dl>
      </div>
      {c.risk === "suspicious" && (
        <div className="mt-3">
          <Callout tone="high" title="What to do">
            Check the program's location and publisher. If you don't recognise it, scan it with Windows Security. ORBIT won't block or end anything automatically.
          </Callout>
        </div>
      )}
    </div>
  );
}
