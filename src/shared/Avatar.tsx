// Round account picture, or initials on a gradient when Windows has no picture.
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

export function Avatar({ name, picture, size = 36 }: { name: string; picture?: string | null; size?: number }) {
  return picture ? (
    <img src={picture} alt="" width={size} height={size} className="shrink-0 rounded-full object-cover ring-2 ring-accent/40" style={{ width: size, height: size }} />
  ) : (
    <span className="grid shrink-0 place-items-center rounded-full bg-[linear-gradient(135deg,var(--orbit-info),var(--orbit-violet))] font-semibold text-white ring-2 ring-accent/30" style={{ width: size, height: size, fontSize: size * 0.38 }}>
      {initials(name)}
    </span>
  );
}
