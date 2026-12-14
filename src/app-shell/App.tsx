import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { ToastProvider } from "@/shared/overlays";
import { ErrorState, LoadingBlock } from "@/shared/ui";
import { OrbitError } from "@/shared/ipc";
import { GlobalSearch } from "./GlobalSearch";
import { Onboarding } from "./Onboarding";
import { RouterProvider, ROUTES, useNav, type RouteId } from "./router";
import { SettingsProvider } from "./settings";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import { ChargingOverlay } from "@/modules/battery-intelligence/ChargingAnimation";

const pages: Record<RouteId, React.LazyExoticComponent<() => ReactNode>> = {
  overview: lazy(() => import("@/modules/overview/OverviewPage")),
  protection: lazy(() => import("@/modules/protection/ProtectionPage")),
  performance: lazy(() => import("@/modules/performance/PerformancePage")),
  rewind: lazy(() => import("@/modules/rewind/RewindPage")),
  gaming: lazy(() => import("@/modules/gaming/GamingPage")),
  spotify: lazy(() => import("@/modules/spotify/SpotifyPage")),
  twin: lazy(() => import("@/modules/twin/TwinPage")),
  tripwire: lazy(() => import("@/modules/tripwire/TripwirePage")),
  ambient: lazy(() => import("@/modules/ambient/AmbientPage")),
  assistant: lazy(() => import("@/modules/assistant/AssistantPage")),
  forecast: lazy(() => import("@/modules/forecast/ForecastPage")),
  costs: lazy(() => import("@/modules/costs/CostsPage")),
  usage: lazy(() => import("@/modules/usage/UsagePage")),
  apps: lazy(() => import("@/modules/apps/AppsPage")),
  cleanup: lazy(() => import("@/modules/cleanup/CleanupPage")),
  startup: lazy(() => import("@/modules/startup/StartupPage")),
  changes: lazy(() => import("@/modules/changes/ChangesPage")),
  companion: lazy(() => import("@/modules/companion/CompanionPage")),
  screentime: lazy(() => import("@/modules/screen-time/ScreenTimePage")),
  health: lazy(() => import("@/modules/health/HealthPage")),
  media: lazy(() => import("@/modules/media/MediaPage")),
  report: lazy(() => import("@/modules/report/ReportPage")),
  privacy: lazy(() => import("@/modules/privacy/PrivacyPage")),
  storage: lazy(() => import("@/modules/storage/StoragePage")),
  automation: lazy(() => import("@/modules/automation/AutomationPage")),
  about: lazy(() => import("@/modules/this-pc/ThisPcPage")),
  devices: lazy(() => import("@/modules/devices/DevicesPage")),
  tests: lazy(() => import("@/modules/hardware-tests/HardwareTestsPage")),
  profile: lazy(() => import("@/modules/profile/ProfilePage")),
  programs: lazy(() => import("@/modules/programs/ProgramsPage")),
  wifi: lazy(() => import("@/modules/wifi/WifiPage")),
  network: lazy(() => import("@/modules/network-activity/NetworkActivityPage")),
  usb: lazy(() => import("@/modules/usb-security/UsbSecurityPage")),
  vuln: lazy(() => import("@/modules/vulnerability-monitor/VulnerabilityPage")),
  drivers: lazy(() => import("@/modules/drivers/DriversPage")),
  devmon: lazy(() => import("@/modules/local-development/LocalDevelopmentPage")),
  logs: lazy(() => import("@/modules/log-analyzer/LogAnalyzerPage")),
  battery: lazy(() => import("@/modules/battery-intelligence/BatteryPage")),
  diagnostics: lazy(() => import("@/modules/network-troubleshooter/TroubleshooterPage")),
  activity: lazy(() => import("@/modules/activity-history/ActivityHistoryPage")),
  settings: lazy(() => import("@/modules/settings/SettingsPage")),
};

/** A crash in one module never takes down the shell or the other modules. */
class ModuleBoundary extends Component<{ children: ReactNode; name: string }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidUpdate(prev: { name: string }) {
    if (prev.name !== this.props.name && this.state.error) this.setState({ error: null });
  }
  render() {
    if (this.state.error)
      return (
        <ErrorState
          error={new OrbitError("internal", `The ${this.props.name} module hit an unexpected error: ${this.state.error.message}. Other modules are unaffected.`)}
          onRetry={() => this.setState({ error: null })}
        />
      );
    return this.props.children;
  }
}

function Shell() {
  const { route } = useNav();
  const [searchOpen, setSearchOpen] = useState(false);
  const Page = pages[route];
  const label = ROUTES.find((r) => r.id === route)?.label ?? route;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    document.title = `${label} · ORBIT`;
  }, [label]);

  return (
    <div className="flex h-full bg-bg text-fg">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar onSearch={() => setSearchOpen(true)} />
        <main className="flex min-h-0 flex-1 flex-col" id="main">
          <ModuleBoundary name={label}>
            <Suspense fallback={<LoadingBlock label={`Loading ${label}`} />}>
              <Page />
            </Suspense>
          </ModuleBoundary>
        </main>
      </div>
      <GlobalSearch open={searchOpen} onClose={() => setSearchOpen(false)} />
      <Onboarding />
      <ChargingOverlay />
    </div>
  );
}

export default function App() {
  return (
    <RouterProvider>
      <SettingsProvider>
        <ToastProvider>
          <Shell />
        </ToastProvider>
      </SettingsProvider>
    </RouterProvider>
  );
}
