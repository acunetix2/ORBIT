import {
  Activity,
  AudioLines,
  Eye,
  FileBarChart,
  Layers,
  Workflow,
  Cpu,
  HeartPulse,
  Hourglass,
  Keyboard,
  MonitorSmartphone,
  UserRound,
  BatteryCharging,
  CircuitBoard,
  Code2,
  FileText,
  History,
  LayoutDashboard,
  LayoutGrid,
  Settings,
  ShieldCheck,
  Stethoscope,
  Usb,
  Wifi,
  Sparkles,
  TrendingUp,
  Wallet,
  PieChart,
  AppWindow,
  Eraser,
  Rocket,
  GitCompareArrows,
  Smartphone,
  Box,
  ShieldAlert,
  Gamepad2,
  Music2,
  Monitor,
  Shield,
  Gauge,
  type LucideIcon,
} from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useEvent } from "@/shared/hooks";

export type RouteId = "protection" | "performance" | "gaming" | "spotify" | "rewind" | "twin" | "tripwire" | "ambient" | "overview" | "assistant" | "forecast" | "costs" | "usage" | "apps" | "cleanup" | "startup" | "changes" | "companion" | "report" | "privacy" | "storage" | "automation" | "screentime" | "health" | "media" | "about" | "devices" | "tests" | "profile" | "programs" | "wifi" | "network" | "usb" | "vuln" | "drivers" | "devmon" | "logs" | "battery" | "diagnostics" | "activity" | "settings";

export interface RouteDef {
  id: RouteId;
  label: string;
  icon: LucideIcon;
  group: "main" | "monitor" | "hardware" | "tools" | "system" | "hidden";
}

/** The six requested tools are separate destinations (plus troubleshooting), never merged. */
export const ROUTES: RouteDef[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard, group: "main" },
  { id: "assistant", label: "Ask ORBIT", icon: Sparkles, group: "main" },
  { id: "rewind", label: "Rewind", icon: History, group: "main" },
  { id: "twin", label: "3D PC", icon: Box, group: "main" },
  { id: "screentime", label: "Screen time", icon: Hourglass, group: "main" },
  { id: "health", label: "Machine health", icon: HeartPulse, group: "main" },
  { id: "media", label: "Media", icon: AudioLines, group: "main" },
  { id: "spotify", label: "Spotify", icon: Music2, group: "main" },
  { id: "gaming", label: "Gaming", icon: Gamepad2, group: "main" },
  { id: "ambient", label: "Desk mode", icon: Monitor, group: "main" },
  { id: "report", label: "Weekly report", icon: FileBarChart, group: "main" },
  { id: "programs", label: "Running Programs", icon: LayoutGrid, group: "monitor" },
  { id: "performance", label: "Performance", icon: Gauge, group: "monitor" },
  { id: "network", label: "Network Activity", icon: Activity, group: "monitor" },
  { id: "wifi", label: "Wi-Fi", icon: Wifi, group: "monitor" },
  { id: "battery", label: "Battery Intelligence", icon: BatteryCharging, group: "monitor" },
  { id: "privacy", label: "Privacy", icon: Eye, group: "monitor" },
  { id: "forecast", label: "Forecasts", icon: TrendingUp, group: "monitor" },
  { id: "costs", label: "Costs", icon: Wallet, group: "monitor" },
  { id: "usage", label: "App usage", icon: PieChart, group: "monitor" },
  { id: "startup", label: "Startup", icon: Rocket, group: "monitor" },
  { id: "changes", label: "What changed", icon: GitCompareArrows, group: "monitor" },
  { id: "about", label: "This PC", icon: Cpu, group: "hardware" },
  { id: "devices", label: "Devices", icon: MonitorSmartphone, group: "hardware" },
  { id: "tests", label: "Hardware tests", icon: Keyboard, group: "hardware" },
  { id: "drivers", label: "Drivers", icon: CircuitBoard, group: "hardware" },
  { id: "storage", label: "Storage map", icon: Layers, group: "hardware" },
  { id: "apps", label: "Apps", icon: AppWindow, group: "hardware" },
  { id: "cleanup", label: "Cleanup", icon: Eraser, group: "hardware" },
  { id: "protection", label: "Protection", icon: Shield, group: "hardware" },
  { id: "tripwire", label: "Ransomware tripwire", icon: ShieldAlert, group: "hardware" },
  { id: "usb", label: "USB Security", icon: Usb, group: "hardware" },
  { id: "vuln", label: "Software Vulnerabilities", icon: ShieldCheck, group: "tools" },
  { id: "logs", label: "Log Analyzer", icon: FileText, group: "tools" },
  { id: "diagnostics", label: "Network Troubleshooter", icon: Stethoscope, group: "tools" },
  { id: "devmon", label: "Local Development", icon: Code2, group: "tools" },
  { id: "automation", label: "Automation", icon: Workflow, group: "tools" },
  { id: "companion", label: "Phone", icon: Smartphone, group: "tools" },
  { id: "activity", label: "Activity History", icon: History, group: "system" },
  { id: "settings", label: "Settings", icon: Settings, group: "system" },
  { id: "profile", label: "Profile", icon: UserRound, group: "hidden" },
];

interface Nav {
  route: RouteId;
  /** Optional sub-target (e.g. a settings section or a search query) passed to the page. */
  param: string | null;
  go: (r: RouteId, param?: string | null) => void;
}

const Ctx = createContext<Nav>({ route: "overview", param: null, go: () => {} });

const parse = (): { route: RouteId; param: string | null } => {
  const [r, p] = window.location.hash.replace(/^#\/?/, "").split("/");
  const route = (ROUTES.find((x) => x.id === r)?.id ?? "overview") as RouteId;
  return { route, param: p ? decodeURIComponent(p) : null };
};

export function RouterProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState(parse);
  useEffect(() => {
    const on = () => setState(parse());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const go = useCallback((route: RouteId, param?: string | null) => {
    window.location.hash = `/${route}${param ? `/${encodeURIComponent(param)}` : ""}`;
  }, []);
  // The main process asks for a page (tray menu, USB device plugged in). Route is "usb" or "usb/<encoded id>".
  useEvent<{ route: string }>("app://navigate", ({ route }) => {
    if (typeof route !== "string" || !/^[a-z]+(\/[^/]*)?$/.test(route)) return;
    window.location.hash = `/${route}`;
  });
  return <Ctx.Provider value={{ ...state, go }}>{children}</Ctx.Provider>;
}

export const useNav = () => useContext(Ctx);
