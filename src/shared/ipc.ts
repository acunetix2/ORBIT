/** Mirrors `AppError` in electron/lib/errors.ts, plus `not_desktop` for browser previews. */
export type ErrorKind =
  | "unsupported"
  | "permission_denied"
  | "not_found"
  | "invalid_input"
  | "unavailable"
  | "cancelled"
  | "internal"
  | "not_desktop";

export class OrbitError extends Error {
  constructor(
    public kind: ErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "OrbitError";
  }
}

type Envelope = { ok: true; data: unknown } | { ok: false; error: { kind: string; message: string } };

interface OrbitBridge {
  invoke(cmd: string, args?: Record<string, unknown>): Promise<Envelope>;
  on(event: string, cb: (payload: unknown) => void): () => void;
}

declare global {
  interface Window {
    orbit?: OrbitBridge;
  }
}

/** True inside the ORBIT desktop app (the preload bridge is present). */
export const isDesktop = (): boolean => typeof window !== "undefined" && !!window.orbit;

export function toOrbitError(e: unknown): OrbitError {
  if (e instanceof OrbitError) return e;
  if (e && typeof e === "object" && "kind" in e) {
    const o = e as { kind: string; message?: unknown };
    return new OrbitError(o.kind as ErrorKind, String(o.message ?? o.kind));
  }
  if (e instanceof Error) return new OrbitError("internal", e.message);
  return new OrbitError("internal", String(e));
}

/** Invoke a native command. Never substitutes data when the native layer is absent. */
export async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!window.orbit) {
    throw new OrbitError("not_desktop", "This view needs the ORBIT desktop app. System data is not available in a browser preview.");
  }
  const r = await window.orbit.invoke(cmd, args);
  if (!r.ok) throw new OrbitError(r.error.kind as ErrorKind, r.error.message);
  return r.data as T;
}

export function on<T>(event: string, handler: (payload: T) => void): () => void {
  return window.orbit ? window.orbit.on(event, (p) => handler(p as T)) : () => {};
}
