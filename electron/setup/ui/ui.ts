// ORBIT Setup wizard UI.
// New install: Welcome → Before you install → Terms (scroll, then agree or decline) → Location → Options → Installing → Finish.
// Already installed: Welcome (update summary) → Updating → Finish, with "Custom install" as a way out.
import "@fontsource-variable/manrope";
import "@fontsource-variable/space-grotesk";
import "@fontsource/michroma";
import "./ui.css";
import { TERMS_HTML } from "./terms";

interface Bridge {
  invoke<T = unknown>(cmd: string, arg?: unknown): Promise<T>;
  onProgress(cb: (p: Progress) => void): () => void;
}
interface Info {
  version: string;
  defaultDir: string;
  existing: { dir: string; version: string | null; compare: number; patch: boolean; patchBytes: number } | null;
  bytes: number;
  running: boolean;
}
interface Progress {
  step: string;
  done: number;
  total: number;
  file?: string;
}

const setup = (window as unknown as { setup: Bridge }).setup;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

type PageId = "welcome" | "privacy" | "terms" | "declined" | "location" | "options" | "installing" | "done";
const INSTALL_STEPS: { id: PageId; label: string }[] = [
  { id: "welcome", label: "Welcome" },
  { id: "privacy", label: "Before you install" },
  { id: "terms", label: "Terms & privacy" },
  { id: "location", label: "Install location" },
  { id: "options", label: "Options" },
  { id: "installing", label: "Install" },
];
const UPDATE_STEPS: { id: PageId; label: string }[] = [
  { id: "welcome", label: "Welcome" },
  { id: "installing", label: "Update" },
];
const steps = () => (state.mode === "update" ? UPDATE_STEPS : INSTALL_STEPS);
const RUNNING = "ORBIT_RUNNING";

const state = {
  page: "welcome" as PageId,
  info: null as Info | null,
  dir: "",
  dirError: "",
  free: null as number | null,
  desktopShortcut: true,
  startMenuShortcut: true,
  startAtLogin: false,
  runInBackground: true,
  launch: true,
  progress: null as Progress | null,
  error: "",
  installedTo: "",
  mode: "install" as "install" | "update",
  patched: false,
  closing: false,
  /** Scrolled to the end of the terms (Agree is enabled only then). */
  termsRead: false,
  agreed: false,
};
const isRunningError = () => state.error.startsWith(RUNNING);
const cleanError = () => state.error.replace(new RegExp(`^${RUNNING}:\\s*`), "");

const mb = (b: number) => (b >= 1073741824 ? `${(b / 1073741824).toFixed(1)} GB` : `${Math.round(b / 1048576)} MB`);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const ICON = {
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  home: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  shield: '<path d="M12 3 4 6v6c0 5 3.4 8 8 9 4.6-1 8-4 8-9V6l-8-3Z"/><path d="m9 12 2 2 4-4"/>',
  hand: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  check: '<path d="m5 12 5 5L20 7"/>',
  alert: '<path d="M12 3 2 20h20L12 3Z"/><path d="M12 10v4M12 17h.01"/>',
};
const svg = (name: keyof typeof ICON, cls = "ico") =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;

function toggle(key: "desktopShortcut" | "startMenuShortcut" | "startAtLogin" | "runInBackground" | "launch", title: string, desc: string) {
  const on = state[key];
  return `<button class="option" role="switch" aria-checked="${on}" data-toggle="${key}">
      <span class="option-text"><span class="option-title">${title}</span><span class="option-desc">${desc}</span></span>
      <span class="switch ${on ? "on" : ""}"><span class="knob"></span></span>
    </button>`;
}

function pageHtml(): string {
  const i = state.info;
  switch (state.page) {
    case "welcome":
      if (state.mode === "update" && i?.existing) {
        const e = i.existing;
        const from = e.version ?? "an earlier version";
        const verb = e.compare > 0 ? "Update" : e.compare === 0 ? "Repair" : "Reinstall";
        const what =
          e.compare > 0
            ? `Setup will update ORBIT from <b>${esc(from)}</b> to <b>${esc(i.version)}</b>.`
            : e.compare === 0
              ? `ORBIT <b>${esc(i.version)}</b> is already installed. Setup can repair it by replacing its files.`
              : `A newer ORBIT (<b>${esc(from)}</b>) is installed. Setup can replace it with <b>${esc(i.version)}</b>.`;
        return `
        <h2>${verb} ORBIT</h2>
        <p class="sub">${what} No need to uninstall first. Your history, settings and shortcuts are kept.</p>
        <dl class="space">
          <div><dt>Installed in</dt><dd class="path">${esc(e.dir)}</dd></div>
          <div><dt>${e.patch ? "Patch" : "Full refresh"}</dt><dd>${e.patch ? mb(e.patchBytes) : mb(i.bytes)}</dd></div>
        </dl>
        ${i.running ? `<div class="note">${svg("alert", "ico")}<span>ORBIT is open. Setup will ask before closing it.</span></div>` : ""}
        <p class="muted"><button class="link" id="custom">Custom install instead (choose folder and options)</button></p>`;
      }
      return `
        <div class="hero">
          <img class="hero-mark" src="orbit-mark.svg" alt="" width="88" height="88" />
          <h1>Welcome to ORBIT</h1>
          <p class="lead">Setup will install <b>ORBIT ${esc(i?.version ?? "")}</b>, one place to see your PC's network activity, USB devices, drivers, installed software, logs, battery and local dev servers.</p>
          ${
            i?.existing
              ? `<div class="note">${svg("check", "ico accent")}<span>ORBIT ${esc(i.existing.version ?? "")} is already installed in <code>${esc(i.existing.dir)}</code>. Setup will update it. Your history and settings are kept.</span></div>`
              : ""
          }
          <p class="muted">Click Next to continue, or Cancel to exit Setup.</p>
        </div>`;
    case "privacy":
      return `
        <h2>Before you install</h2>
        <p class="sub">What ORBIT does on this PC, in plain terms.</p>
        <ul class="facts">
          <li>${svg("eye")}<div><b>Reads, doesn't change.</b><span>ORBIT shows what Windows already reports. It never changes firewall, DNS, proxy, drivers or power settings on its own.</span></div></li>
          <li>${svg("home")}<div><b>Stays on this PC.</b><span>History and settings are stored locally. Nothing is uploaded, and there's no account.</span></div></li>
          <li>${svg("shield")}<div><b>Least privilege.</b><span>Installs for you only. No administrator rights are needed or requested.</span></div></li>
          <li>${svg("hand")}<div><b>You stay in control.</b><span>Ending a process or disabling a device always asks first, and is recorded in Activity History.</span></div></li>
        </ul>`;
    case "terms":
      return `
        <h2>Terms &amp; privacy</h2>
        <p class="sub">Read to the end to continue. Decline to exit without installing.</p>
        <div class="terms" id="terms" tabindex="0" aria-label="Terms of Use and Privacy Notice">${TERMS_HTML}</div>
        <p class="terms-hint" id="terms-hint">${state.termsRead ? "Thanks for reading." : "Scroll down to the end to enable “I agree”."}</p>`;
    case "declined":
      return `
        <div class="hero">
          <img class="hero-mark" src="orbit-mark.svg" alt="" width="72" height="72" />
          <h1>ORBIT was not installed</h1>
          <p class="lead">You declined the terms, so Setup made no changes to this PC. Run Setup again any time to install ORBIT.</p>
        </div>`;
    case "location":
      return `
        <h2>Install location</h2>
        <p class="sub">ORBIT installs for your Windows account only.</p>
        <label class="field-label" for="dir">Folder</label>
        <div class="field-row">
          <div class="field ${state.dirError ? "invalid" : ""}">${svg("folder")}<input id="dir" spellcheck="false" value="${esc(state.dir)}" /></div>
          <button class="btn secondary" id="browse">Browse…</button>
        </div>
        ${state.dirError ? `<p class="error-text">${svg("alert", "ico sm")}${esc(state.dirError)}</p>` : ""}
        <dl class="space">
          <div><dt>Space required</dt><dd>${i ? mb(i.bytes) : "…"}</dd></div>
          <div><dt>Space available</dt><dd>${state.free == null ? "…" : mb(state.free)}</dd></div>
        </dl>`;
    case "options":
      return `
        <h2>Options</h2>
        <p class="sub">You can change the last two later in ORBIT's Settings.</p>
        <div class="options">
          ${toggle("startMenuShortcut", "Start menu shortcut", "Find ORBIT by searching in Start.")}
          ${toggle("desktopShortcut", "Desktop shortcut", "An ORBIT icon on your desktop.")}
          ${toggle("runInBackground", "Keep running in the background", "Closing the window leaves ORBIT in the tray, so it can react when a USB device is plugged in.")}
          ${toggle("startAtLogin", "Start ORBIT when I sign in", "Starts quietly in the tray.")}
        </div>`;
    case "installing": {
      const p = state.progress;
      const pct = p && p.total ? Math.min(100, Math.round((p.done / p.total) * 100)) : 0;
      const upd = state.mode === "update";
      if (state.error && isRunningError())
        return `
        <h2>Close ORBIT to continue</h2>
        <p class="sub">${esc(cleanError())}</p>
        <div class="note">${svg("alert", "ico")}<span>Click <b>Close ORBIT and continue</b> and Setup will close ORBIT (including its tray icon), then ${upd ? "update" : "install"} it. Anything ORBIT already saved is kept. Or quit it yourself from the tray icon and click the button.</span></div>`;
      if (state.error)
        return `
        <h2>Setup couldn't finish</h2>
        <div class="note danger">${svg("alert", "ico")}<span>${esc(cleanError())}</span></div>
        <p class="muted">${upd ? "Your current ORBIT was left in place." : "Nothing outside the install folder was changed."} Click Retry to try again${upd ? "" : ", or Back to change options"}.</p>`;
      return `
        <h2>${state.closing ? "Closing ORBIT" : upd ? "Updating ORBIT" : "Installing ORBIT"}</h2>
        <p class="sub">${esc(p?.step ?? "Starting…")}</p>
        <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><div class="bar" style="width:${pct}%"></div></div>
        <div class="progress-meta"><span class="mono">${esc(p?.file ?? "")}</span><span>${p ? `${mb(p.done)} of ${mb(p.total)}` : ""}</span></div>`;
    }
    case "done":
      return `
        <div class="hero">
          <div class="done-badge">${svg("check", "ico lg")}</div>
          <h1>${state.mode === "update" ? `ORBIT ${esc(i?.version ?? "")} is ready` : "ORBIT is installed"}</h1>
          <p class="lead">${
            state.mode === "update"
              ? `${state.patched ? "Patched" : "Updated"} in <code>${esc(state.installedTo)}</code>. Your history and settings are where you left them.`
              : `Installed to <code>${esc(state.installedTo)}</code>. You can uninstall it any time from Settings › Apps.`
          }</p>
          <div class="options narrow">${toggle("launch", "Open ORBIT now", "")}</div>
        </div>`;
  }
}

/** Some pages set styles that the CSP blocks as inline attributes; apply them through the CSSOM. */
function applyDynamicStyles() {
  const bar = document.querySelector<HTMLElement>(".bar");
  const pct = document.querySelector<HTMLElement>(".progress")?.getAttribute("aria-valuenow");
  if (bar && pct) bar.style.width = `${pct}%`;
}

function render() {
  const order = steps().map((s) => s.id);
  const cur = state.page === "done" ? order.length : state.page === "declined" ? order.indexOf("terms") : order.indexOf(state.page);
  $("steps").innerHTML = steps().map(
    (s, n) => `<li class="${n < cur ? "past" : n === cur ? "current" : ""}"><span class="dot">${n < cur ? svg("check", "ico xs") : n + 1}</span>${s.label}</li>`,
  ).join("");

  const page = $("page");
  page.innerHTML = pageHtml().replace(/ style="[^"]*"/g, "");
  page.classList.remove("enter");
  void page.offsetWidth;
  page.classList.add("enter");
  applyDynamicStyles();

  const back = $<HTMLButtonElement>("back");
  const next = $<HTMLButtonElement>("next");
  const cancel = $<HTMLButtonElement>("cancel");
  const installing = state.page === "installing" && !state.error;
  const upd = state.mode === "update";
  back.hidden = state.page === "welcome" || state.page === "done" || state.page === "declined" || installing || (upd && state.page === "installing");
  cancel.hidden = state.page === "done" || state.page === "declined" || installing;
  cancel.textContent = state.page === "terms" ? "Decline" : "Cancel";
  next.hidden = installing;
  const ex = state.info?.existing;
  next.textContent =
    state.page === "installing"
      ? isRunningError()
        ? "Close ORBIT and continue"
        : "Retry"
      : state.page === "done"
        ? "Finish"
        : state.page === "declined"
          ? "Close"
          : state.page === "terms"
            ? "I agree"
        : state.page === "options"
          ? "Install"
          : upd && state.page === "welcome"
            ? ex && ex.compare > 0
              ? "Update"
              : ex && ex.compare === 0
                ? "Repair"
                : "Reinstall"
            : "Next";
  next.disabled = (state.page === "location" && !state.dir.trim()) || (state.page === "terms" && !state.termsRead);
  if (state.page === "terms") {
    const box = $("terms");
    const check = () => {
      if (state.termsRead || box.scrollTop + box.clientHeight < box.scrollHeight - 24) return;
      state.termsRead = true;
      next.disabled = false;
      $("terms-hint").textContent = "Thanks for reading.";
    };
    box.addEventListener("scroll", check);
    check();
  }
  document.querySelectorAll<HTMLButtonElement>('[data-win="close"]').forEach((b) => (b.disabled = installing));

  page.querySelectorAll<HTMLButtonElement>("[data-toggle]").forEach((b) =>
    b.addEventListener("click", () => {
      const k = b.dataset.toggle as "desktopShortcut";
      state[k] = !state[k];
      b.setAttribute("aria-checked", String(state[k]));
      b.querySelector(".switch")?.classList.toggle("on", state[k]);
    }),
  );
  page.querySelector("#custom")?.addEventListener("click", () => {
    state.mode = "install";
    render();
  });
  if (state.page === "location") {
    const input = $<HTMLInputElement>("dir");
    input.addEventListener("input", () => {
      state.dir = input.value;
      next.disabled = !state.dir.trim();
    });
    input.addEventListener("keydown", (e) => e.key === "Enter" && next.click());
    $("browse").addEventListener("click", async () => {
      const picked = await setup.invoke<string | null>("pickDir", state.dir);
      if (picked) {
        state.dir = picked;
        await checkDir();
        render();
      }
    });
  }
  // Keyboard users land on the main action (or the folder field); nothing looks pre-selected.
  (page.querySelector<HTMLElement>("input") ?? (next.hidden ? null : next))?.focus();
}

async function checkDir(): Promise<boolean> {
  const r = await setup.invoke<{ ok: boolean; dir?: string; free?: number | null; error?: string }>("checkDir", state.dir);
  if (r.ok) {
    state.dir = r.dir!;
    state.free = r.free ?? null;
    state.dirError = state.info && r.free != null && r.free < state.info.bytes ? `Not enough space: ORBIT needs ${mb(state.info.bytes)}.` : "";
    return !state.dirError;
  }
  state.dirError = r.error ?? "This folder can't be used.";
  return false;
}

async function install() {
  state.page = "installing";
  state.error = "";
  state.progress = null;
  render();
  const off = setup.onProgress((p) => {
    state.progress = p;
    const sub = document.querySelector(".sub");
    if (sub && !state.error) {
      sub.textContent = p.step;
      const pct = p.total ? Math.min(100, Math.round((p.done / p.total) * 100)) : 0;
      document.querySelector(".progress")?.setAttribute("aria-valuenow", String(pct));
      const bar = document.querySelector<HTMLElement>(".bar");
      if (bar) bar.style.width = `${pct}%`;
      const meta = document.querySelector(".progress-meta");
      if (meta) meta.innerHTML = `<span class="mono">${esc(p.file ?? "")}</span><span>${mb(p.done)} of ${mb(p.total)}</span>`;
    }
  });
  try {
    const r =
      state.mode === "update"
        ? await setup.invoke<{ dest: string; patched: boolean }>("update")
        : await setup.invoke<{ dest: string; patched?: boolean }>("install", {
            dir: state.dir,
            desktopShortcut: state.desktopShortcut,
            startMenuShortcut: state.startMenuShortcut,
            startAtLogin: state.startAtLogin,
            runInBackground: state.runInBackground,
            agreedTerms: state.agreed,
          });
    state.installedTo = r.dest;
    state.patched = !!r.patched;
    await new Promise((res) => setTimeout(res, 350));
    state.page = "done";
  } catch (e) {
    state.error = String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
  } finally {
    off();
    render();
  }
}

/** Only after the user clicked "Close ORBIT and continue". */
async function closeAndContinue() {
  state.error = "";
  state.closing = true;
  state.page = "installing";
  render();
  const closed = await setup.invoke<boolean>("closeOrbit");
  state.closing = false;
  if (!closed) {
    state.error = `${RUNNING}: ORBIT didn't close. Quit it from its tray icon (right-click, Quit ORBIT), then click the button again.`;
    return render();
  }
  return install();
}

async function next() {
  switch (state.page) {
    case "welcome":
      if (state.mode === "update") return install();
      state.page = "privacy";
      break;
    case "privacy":
      state.page = "terms";
      break;
    case "terms":
      if (!state.termsRead) return;
      state.agreed = true;
      state.page = "location";
      if (state.free == null) await checkDir();
      break;
    case "location":
      if (!(await checkDir())) break;
      state.page = "options";
      break;
    case "installing":
      return isRunningError() ? closeAndContinue() : install();
    case "options":
      return install();
    case "declined":
      await setup.invoke("window", "close");
      return;
    case "done":
      if (state.launch) await setup.invoke("launch", state.installedTo);
      else await setup.invoke("window", "close");
      return;
  }
  render();
}

function back() {
  const prev: Partial<Record<PageId, PageId>> = { privacy: "welcome", terms: "privacy", location: "terms", options: "location", installing: "options" };
  state.page = prev[state.page] ?? state.page;
  state.error = "";
  render();
}

$("next").addEventListener("click", () => void next());
$("back").addEventListener("click", back);
$("cancel").addEventListener("click", () => {
  if (state.page === "terms") {
    state.agreed = false;
    state.page = "declined";
    return render();
  }
  void setup.invoke("window", "close");
});
document.querySelectorAll<HTMLButtonElement>("[data-win]").forEach((b) => b.addEventListener("click", () => void setup.invoke("window", b.dataset.win)));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("cancel").hidden) void setup.invoke("window", "close");
});

// Dev screenshot hook (see electron/setup/main.ts).
(window as unknown as { __goto: (p: PageId | "running") => void }).__goto = (p) => {
  state.page = p === "running" ? "installing" : p;
  if (p === "installing") state.progress = { step: "Copying files", done: 141 * 1048576, total: 352 * 1048576, file: "resources.pak" };
  if (p === "done") state.installedTo = state.dir;
  if (p === "running") {
    state.page = "installing";
    state.error = `${RUNNING}: ORBIT is running. Setup needs to close it before updating.`;
  }
  render();
};

setup.invoke<Info>("info").then((info) => {
  state.info = info;
  state.dir = info.defaultDir;
  if (info.existing) state.mode = "update";
  $("version").textContent = `Version ${info.version}`;
  render();
});
render();
