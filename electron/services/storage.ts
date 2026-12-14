// Storage map: where disk space goes inside a folder you choose (your user folder by default),
// the biggest files, files untouched for over a year, and likely duplicates (same name and size).
// Read-only: ORBIT never deletes anything here; "Show in Explorer" hands control to you.
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute } from "node:path";
import { invalid } from "../lib/errors";
import { psOnce } from "../platform/powershell";

export interface StorageNode {
  name: string;
  path: string;
  bytes: number;
  files: number;
  children?: StorageNode[];
}

export interface StorageFile {
  path: string;
  bytes: number;
  modified: string;
}

export interface StorageScan {
  root: string;
  scannedAt: string;
  durationMs: number;
  totalBytes: number;
  totalFiles: number;
  skipped: number;
  tree: StorageNode[];
  largest: StorageFile[];
  old: StorageFile[];
  duplicates: { name: string; bytes: number; paths: string[] }[];
  truncated: boolean;
}

const CS = String.raw`
using System; using System.IO; using System.Collections.Generic; using System.Linq;
public static class OrbitStorage {
  public class F { public string p; public long b; public DateTime m; }
  public static object Scan(string root, int maxFiles, double maxSeconds) {
    var t0 = DateTime.UtcNow;
    var top = new Dictionary<string, long[]>(StringComparer.OrdinalIgnoreCase);   // level 1
    var sub = new Dictionary<string, long[]>(StringComparer.OrdinalIgnoreCase);   // level 2
    var big = new List<F>(); var old = new List<F>(); var dupe = new Dictionary<string, List<string>>();
    long total = 0, count = 0; int skipped = 0; bool truncated = false;
    var cutoff = DateTime.UtcNow.AddDays(-365);
    var stack = new Stack<string>(); stack.Push(root);
    while (stack.Count > 0) {
      if (count >= maxFiles || (DateTime.UtcNow - t0).TotalSeconds > maxSeconds) { truncated = true; break; }
      var dir = stack.Pop();
      string[] files, dirs;
      try { files = Directory.GetFiles(dir); dirs = Directory.GetDirectories(dir); } catch { skipped++; continue; }
      foreach (var d in dirs) {
        try { if ((File.GetAttributes(d) & FileAttributes.ReparsePoint) != 0) continue; } catch { continue; }
        stack.Push(d);
      }
      var rel = dir.Length > root.Length ? dir.Substring(root.Length).TrimStart('\\') : "";
      var parts = rel.Split(new[] {'\\'}, StringSplitOptions.RemoveEmptyEntries);
      string k1 = parts.Length > 0 ? parts[0] : "(files here)";
      string k2 = parts.Length > 1 ? parts[0] + "\\" + parts[1] : null;
      foreach (var f in files) {
        FileInfo fi; try { fi = new FileInfo(f); if ((fi.Attributes & FileAttributes.ReparsePoint) != 0) continue; } catch { continue; }
        long b = fi.Length; total += b; count++;
        long[] a; if (!top.TryGetValue(k1, out a)) { a = new long[2]; top[k1] = a; } a[0] += b; a[1]++;
        if (k2 != null) { if (!sub.TryGetValue(k2, out a)) { a = new long[2]; sub[k2] = a; } a[0] += b; a[1]++; }
        if (b >= 50L * 1024 * 1024) {
          var x = new F { p = f, b = b, m = fi.LastWriteTimeUtc };
          big.Add(x); if (fi.LastWriteTimeUtc < cutoff && fi.LastAccessTimeUtc < cutoff) old.Add(x);
          var key = fi.Name.ToLowerInvariant() + "|" + b;
          List<string> l; if (!dupe.TryGetValue(key, out l)) { l = new List<string>(); dupe[key] = l; } l.Add(f);
        }
      }
    }
    Func<F, object> fo = x => new { path = x.p, bytes = x.b, modified = x.m.ToString("o") };
    return new {
      totalBytes = total, totalFiles = count, skipped = skipped, truncated = truncated,
      durationMs = (long)(DateTime.UtcNow - t0).TotalMilliseconds,
      top = top.Select(kv => new { name = kv.Key, bytes = kv.Value[0], files = kv.Value[1] }).ToArray(),
      sub = sub.Select(kv => new { name = kv.Key, bytes = kv.Value[0], files = kv.Value[1] }).ToArray(),
      largest = big.OrderByDescending(x => x.b).Take(40).Select(fo).ToArray(),
      old = old.OrderByDescending(x => x.b).Take(40).Select(fo).ToArray(),
      duplicates = dupe.Where(kv => kv.Value.Count > 1).OrderByDescending(kv => long.Parse(kv.Key.Split('|')[1]) * (kv.Value.Count - 1)).Take(30)
        .Select(kv => new { name = kv.Key.Split('|')[0], bytes = long.Parse(kv.Key.Split('|')[1]), paths = kv.Value.ToArray() }).ToArray()
    };
  }
}`;

interface Raw {
  totalBytes: number;
  totalFiles: number;
  skipped: number;
  truncated: boolean;
  durationMs: number;
  top: { name: string; bytes: number; files: number }[];
  sub: { name: string; bytes: number; files: number }[];
  largest: StorageFile[];
  old: StorageFile[];
  duplicates: { name: string; bytes: number; paths: string[] }[];
}

export function buildTree(root: string, raw: Pick<Raw, "top" | "sub">): StorageNode[] {
  const join = (...p: string[]) => [root.replace(/\\+$/, ""), ...p].join("\\");
  return raw.top
    .map((t) => ({
      name: t.name,
      path: t.name === "(files here)" ? root : join(t.name),
      bytes: t.bytes,
      files: t.files,
      children: raw.sub
        .filter((s) => s.name.split("\\")[0].toLowerCase() === t.name.toLowerCase())
        .map((s) => ({ name: s.name.split("\\")[1], path: join(s.name), bytes: s.bytes, files: s.files }))
        .sort((a, b) => b.bytes - a.bytes)
        .slice(0, 24),
    }))
    .sort((a, b) => b.bytes - a.bytes);
}

let running: Promise<StorageScan> | null = null;
let last: StorageScan | null = null;

export const lastScan = () => last;

export function scan(rootArg?: unknown): Promise<StorageScan> {
  const root = typeof rootArg === "string" && rootArg ? rootArg : homedir();
  if (!isAbsolute(root) || root.length > 260 || /[\u0000-\u001f"]/.test(root) || !existsSync(root) || !statSync(root).isDirectory()) throw invalid("root: expected an existing folder");
  if (running) return running;
  // The path travels as base64 so no character in it can change the script.
  const b64 = Buffer.from(root, "utf8").toString("base64");
  const script = `$ErrorActionPreference='Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -TypeDefinition @'
${CS}
'@ -Language CSharp
$root = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'))
$r = [OrbitStorage]::Scan($root, 2000000, 240)
$r | ConvertTo-Json -Depth 5 -Compress`;
  const started = Date.now();
  running = psOnce(script, 300_000)
    .then((out) => {
      const raw = JSON.parse(out.trim().replace(/^﻿/, "")) as Raw;
      const res: StorageScan = {
        root,
        scannedAt: new Date().toISOString(),
        durationMs: raw.durationMs || Date.now() - started,
        totalBytes: raw.totalBytes,
        totalFiles: raw.totalFiles,
        skipped: raw.skipped,
        truncated: raw.truncated,
        tree: buildTree(root, raw),
        largest: raw.largest ?? [],
        old: raw.old ?? [],
        duplicates: (raw.duplicates ?? []).map((d) => ({ ...d, paths: [...d.paths] })),
      };
      last = res;
      return res;
    })
    .finally(() => (running = null));
  return running;
}
