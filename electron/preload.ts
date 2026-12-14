// Sandboxed preload: exposes exactly two functions to the renderer. No Node APIs leak.
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

type Envelope = { ok: true; data: unknown } | { ok: false; error: { kind: string; message: string } };

contextBridge.exposeInMainWorld("orbit", {
  invoke: (cmd: string, args?: Record<string, unknown>): Promise<Envelope> => ipcRenderer.invoke("orbit:invoke", cmd, args ?? {}),
  on: (event: string, cb: (payload: unknown) => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, name: string, payload: unknown) => {
      if (name === event) cb(payload);
    };
    ipcRenderer.on("orbit:event", listener);
    return () => ipcRenderer.removeListener("orbit:event", listener);
  },
});
