// Manual smoke test against the real host: `npm run smoke`. Prints counts and samples
// so a developer can confirm each adapter returns live data on this machine.
import { disposePowerShell, ps } from "./powershell";
import { SCRIPTS, type ScriptName } from "./scripts";

async function main() {
  const params: Partial<Record<ScriptName, Record<string, unknown>>> = {
    ping: { target: "127.0.0.1", count: 2 },
    events: { channel: "System", max: 5 },
  };
  // Scripts that change the system are never run here.
  const skip = new Set<ScriptName>(["scheduled_task_set"]);
  const only = process.argv.slice(2);
  for (const name of Object.keys(SCRIPTS) as ScriptName[]) {
    if (skip.has(name) || (only.length && !only.includes(name))) continue;
    const t = Date.now();
    try {
      const rows = await ps(name, params[name] ?? {}, 60_000);
      console.log(`${name.padEnd(11)} ok   ${String(rows.length).padStart(4)} rows  ${String(Date.now() - t).padStart(5)} ms  ${JSON.stringify(rows[0] ?? null).slice(0, process.env.SMOKE_FULL ? 4000 : 160)}`);
    } catch (e) {
      console.log(`${name.padEnd(11)} FAIL ${(e as Error).message}`);
    }
  }
  disposePowerShell();
}
void main();
