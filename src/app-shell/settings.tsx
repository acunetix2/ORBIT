import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api } from "@/shared/api";
import { isDesktop, toOrbitError } from "@/shared/ipc";
import type { Settings } from "@/shared/types";

interface SettingsCtx {
  settings: Settings | null;
  get: <T>(key: string, fallback: T) => T;
  set: (key: string, value: unknown) => Promise<void>;
  error: string | null;
}

const Ctx = createContext<SettingsCtx>({ settings: null, get: (_k, f) => f, set: async () => {}, error: null });

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isDesktop()) {
      setSettings({});
      return;
    }
    api.settings().then(setSettings, (e) => {
      setError(toOrbitError(e).message);
      setSettings({});
    });
  }, []);

  const font = (settings?.["general.font"] as string) ?? "orbit";
  useEffect(() => {
    document.documentElement.dataset.font = font;
  }, [font]);

  const theme = (settings?.["general.theme"] as string) ?? "dark";
  useEffect(() => {
    const resolved = theme === "system" ? (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark") : theme;
    document.documentElement.dataset.theme = resolved;
  }, [theme]);

  const get = useCallback(<T,>(key: string, fallback: T): T => (settings && key in settings ? (settings[key] as T) : fallback), [settings]);
  const set = useCallback(async (key: string, value: unknown) => {
    await api.setSetting(key, value);
    setSettings((s) => ({ ...(s ?? {}), [key]: value }));
  }, []);

  return <Ctx.Provider value={{ settings, get, set, error }}>{children}</Ctx.Provider>;
}

export const useSettings = () => useContext(Ctx);
