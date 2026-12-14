import type { ListeningPort } from "@/shared/types";

/** Ports commonly used by development tools. Only a hint: any process may use them. */
export const DEV_PORTS: Record<number, string> = {
  3000: "React / Next.js / Express", 3001: "Dev server (alt)", 4173: "Vite preview", 4200: "Angular", 5000: "Flask / .NET",
  5173: "Vite", 5432: "PostgreSQL", 6379: "Redis", 8000: "Django / FastAPI / http.server", 8080: "HTTP alt / Tomcat",
  8888: "Jupyter", 9000: "PHP-FPM / SonarQube / MinIO", 1420: "Tauri dev", 27017: "MongoDB", 3306: "MySQL",
};

export interface PortGroup {
  key: string;
  port: number;
  protocol: "TCP" | "UDP";
  entries: ListeningPort[];
  pids: number[];
  devHint: string | null;
  conflict: boolean;
  exposed: boolean;
}

/**
 * Group listeners by protocol+port. A "conflict" means more than one process holds the
 * same port. That can be legitimate (SO_REUSEADDR, IPv4 and IPv6 sockets of one app), so
 * the UI explains it rather than alarming.
 */
export function groupPorts(ports: ListeningPort[]): PortGroup[] {
  const m = new Map<string, ListeningPort[]>();
  for (const p of ports) {
    const k = `${p.protocol}:${p.port}`;
    m.set(k, [...(m.get(k) ?? []), p]);
  }
  return [...m.entries()]
    .map(([key, entries]) => {
      const pids = [...new Set(entries.map((e) => e.pid).filter((x): x is number => x != null))];
      return {
        key,
        port: entries[0].port,
        protocol: entries[0].protocol,
        entries,
        pids,
        devHint: DEV_PORTS[entries[0].port] ?? null,
        conflict: pids.length > 1,
        exposed: entries.some((e) => e.bindScope === "unspecified" || e.bindScope === "private" || e.bindScope === "public"),
      };
    })
    .sort((a, b) => a.port - b.port || a.protocol.localeCompare(b.protocol));
}

/** Plain-language explanation of who owns a port, for the "Check a port" tool. */
export function explainPort(port: number, groups: PortGroup[]): string {
  const g = groups.filter((x) => x.port === port);
  if (!g.length) return `Nothing is listening on port ${port}. It is free to use.`;
  return g
    .map((x) => {
      const owners = [...new Set(x.entries.map((e) => `${e.processName ?? "unknown process"} (PID ${e.pid ?? "?"})`))].join(", ");
      const where = x.exposed ? "reachable from other devices unless the firewall blocks it" : "only reachable from this computer";
      return `${x.protocol} ${port} is held by ${owners}, ${where}.${x.conflict ? " Several processes share it." : ""}`;
    })
    .join(" ");
}
