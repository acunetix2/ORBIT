# UX design

- **Palette:** near-black green-tinted surfaces (`#070b09`, panels `#0c1210`), green accent `#2ee06f`.
  - Severity colours: critical `#ff5a5f`, high `#ff9640`, medium `#f5c542`.
  - Graph colours follow Task Manager's convention: CPU blue, memory purple, disk green, network orange.
  - A light theme is available.
- **Logo:** a ring planet with a tilted orbit and a satellite in a cyan-to-blue gradient (`assets/orbit-mark.svg`). The mark is the "O" of the wordmark ("O" + "RBIT").
- **Type** (bundled with the app, offline):
  - **Michroma** for the wordmark;
  - **Space Grotesk** for headings and live numbers, with tabular numerals;
  - **Manrope** for text;
  - **JetBrains Mono** for addresses, ports, versions and log lines.
- **Loader:** a 12-bar activity indicator, with bars fading in sequence, for every loading state (`Loader` in `src/shared/ui.tsx`).
- **Icons:** real Windows program icons for processes and ports; lucide line icons for UI.
- **Live data without theatrics:**
  - no "Live" badges or pulsing dots;
  - freshness is shown as "Updated just now", with a refresh button.
- **Provenance labels:** Measured, Observed, Reported, Estimated, Heuristic. Each tells the user how much to trust a value.
- **Actions:** every row with actions has visible icon buttons:
  - details;
  - show in Explorer;
  - end process, mark trusted/untrusted, stop, open Device Manager.

  Destructive actions are red and always confirmed. The most dangerous ones need typed confirmation.
- **Empty, error and permission states** explain what happened and what the user can do.
- **Accessibility:**
  - keyboard navigation (Ctrl+K search, row activation with Enter/Space, Esc closes panels);
  - focus rings, ARIA roles on tables, dialogs and logs;
  - reduced-motion support.

## Controls
- **Dropdowns** are ORBIT's own listbox (`Select` in `src/shared/ui.tsx`): rendered in a portal so cards and dialogs never clip it, with a check on the current value, a 120 ms fade/scale (off with reduced motion), and full keyboard support (arrows, Home/End, type-ahead, Enter, Escape, Tab). Same API as a native select.
- **Buttons**: primary and danger are lit from above (top highlight, coloured glow); secondary is a subtle raised surface. All press down 1 px, and show a focus ring for keyboard users only.

## Tray and USB trigger
Closing the window keeps ORBIT in the tray (Settings › General › Keep running in the background). Plugging in a USB device opens ORBIT on that device (Settings › Notifications › When a USB device is plugged in: open / notification only / do nothing). The tray menu has Open ORBIT, USB Security, Network Activity and Quit.

## Charts (Log Analyzer, Wi-Fi)
- **Log timeline:** stacked bars (critical / errors / warnings / info) with an automatic bucket size (1 minute to 7 days, at most about 60 bars). A compact strip sits above Entries/Grouped; click a bar to filter to that window, and a chip shows and clears the filter. The **Charts** tab adds a level donut, top sources (ranked by problems, then volume; click to search) and a weekday × hour heatmap of warnings and errors.
- **Wi-Fi:** Task Manager-style signal and link-rate graphs (10-minute window), plus a Wi-Fi analyzer channel view with one arc per access point. On 5 GHz, only the real channels are shown, evenly spaced.
- **Running Programs:** rows grouped per executable, like Task Manager, with CPU and memory cells shaded by load (memory relative to a quarter of installed RAM).
