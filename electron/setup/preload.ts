import { contextBridge, ipcRenderer } from "electron";

const CMDS = new Set(["info", "checkDir", "pickDir", "install", "update", "closeOrbit", "isRunning", "launch", "window"]);

contextBridge.exposeInMainWorld("setup", {
  invoke: (cmd: string, arg?: unknown) => {
    if (!CMDS.has(cmd)) return Promise.reject(new Error(`unknown ${cmd}`));
    return ipcRenderer.invoke(`setup:${cmd}`, arg);
  },
  onProgress: (cb: (p: unknown) => void) => {
    const fn = (_e: unknown, p: unknown) => cb(p);
    ipcRenderer.on("setup:progress", fn);
    return () => ipcRenderer.removeListener("setup:progress", fn);
  },
});
