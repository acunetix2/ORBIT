/** Error kinds crossing the main/renderer boundary. Mirrors src/shared/ipc.ts. */
export type ErrorKind =
  | "unsupported"
  | "permission_denied"
  | "not_found"
  | "invalid_input"
  | "unavailable"
  | "cancelled"
  | "internal";

export class AppError extends Error {
  constructor(
    public kind: ErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const invalid = (m: string) => new AppError("invalid_input", m);
export const unavailable = (m: string) => new AppError("unavailable", m);
export const denied = (m: string) => new AppError("permission_denied", m);
export const notFound = (m: string) => new AppError("not_found", m);
export const unsupported = (m: string) => new AppError("unsupported", m);

export function toAppError(e: unknown): AppError {
  if (e instanceof AppError) return e;
  const err = e as NodeJS.ErrnoException;
  if (err?.code === "EPERM" || err?.code === "EACCES") return denied(err.message);
  if (err?.code === "ENOENT") return notFound(err.message);
  return new AppError("internal", err?.message ?? String(e));
}
