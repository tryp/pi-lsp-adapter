import { appendFileSync, existsSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";

export type JobCgroupEntry = (customType: string, data: unknown) => void;

let appendEntry: JobCgroupEntry | undefined;
let failureCount = 0;
/** Occurrences per reason, and the count at which to report again: a missing tier
 * breaks every spawn, so rows land at 1, 2, 4, 8 ... instead of one per failure
 * or a single row whose count stays stale forever. */
let occurrences = new Map<string, number>();
let nextReport = new Map<string, number>();

export function setJobCgroupEntry(entry: JobCgroupEntry | undefined): void {
  appendEntry = entry;
  occurrences = new Map();
  nextReport = new Map();
  failureCount = 0;
}

export function getJobCgroupFailureCount(): number {
  return failureCount;
}

export function joinJobCgroup(pid: number, env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env.PI_JOB_CGROUP;
  if (!value) return false;

  let reason: string | undefined;
  if (!isAbsolute(value)) {
    reason = "PI_JOB_CGROUP must be an absolute path";
  } else {
    try {
      if (!existsSync(value) || !statSync(value).isDirectory()) {
        reason = "PI_JOB_CGROUP is not an existing directory";
      } else {
        appendFileSync(join(value, "cgroup.procs"), `${pid}\n`);
        return true;
      }
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error);
    }
  }

  failureCount++;
  const seen = (occurrences.get(reason) ?? 0) + 1;
  occurrences.set(reason, seen);
  const due = nextReport.get(reason) ?? 1;
  if (seen >= due) {
    nextReport.set(reason, seen === 1 ? 2 : seen * 2);
    try {
      appendEntry?.("pi-tier-join", { pid, ok: false, reason, occurrences: seen, failureCount });
    } catch {
      // Diagnostic recording must never prevent a server or install from starting.
    }
  }
  return false;
}

export function joinSpawnedProcess(child: { pid?: number }): void {
  if (child.pid !== undefined && child.pid > 0) joinJobCgroup(child.pid);
}
