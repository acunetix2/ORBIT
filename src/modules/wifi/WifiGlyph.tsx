/** Wi-Fi fan icon: the dot plus up to three arcs light up with signal strength. */
export function WifiGlyph({ level, color, size = 40, locked }: { level: number; color: string; size?: number; locked?: boolean }) {
  const arcs = [
    "M12 18.5a1.6 1.6 0 1 0 0.01 0Z",
    "M8.6 15.2a4.8 4.8 0 0 1 6.8 0",
    "M5.4 12a9.3 9.3 0 0 1 13.2 0",
    "M2.2 8.8a13.8 13.8 0 0 1 19.6 0",
  ];
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden className="shrink-0">
      {arcs.map((d, i) => (
        <path
          key={i}
          d={d}
          fill={i === 0 ? (level > 0 ? color : "var(--color-line-strong)") : "none"}
          stroke={i === 0 ? "none" : i < level ? color : "var(--color-line-strong)"}
          strokeWidth="2.2"
          strokeLinecap="round"
          style={i < level ? { filter: `drop-shadow(0 0 3px ${color})`, transition: "stroke 400ms" } : { transition: "stroke 400ms" }}
        />
      ))}
      {locked != null && (
        <g transform="translate(15.5 13.5)">
          <rect x="0" y="3.2" width="7.5" height="6" rx="1.2" fill={locked ? "var(--color-fg-muted)" : "var(--color-critical)"} />
          <path d={locked ? "M1.6 3.4V2.2a2.15 2.15 0 0 1 4.3 0v1.2" : "M1.6 3.4V2.2a2.15 2.15 0 0 1 4.3 0"} fill="none" stroke={locked ? "var(--color-fg-muted)" : "var(--color-critical)"} strokeWidth="1.3" />
        </g>
      )}
    </svg>
  );
}
