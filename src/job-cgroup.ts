import { appendFileSync, existsSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";

export type JobCgroupEntry = (customType: string, data: unknown) => void;

let appendEntry: JobCgroupEntry | undefined;
let failureCount = 0;

export function setJobCgroupEntry(entry: JobCgroupEntry | undefined): void {
  appendEntry = entry;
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
  try {
    appendEntry?.("pi-tier-join", { pid, ok: false, reason });
  } catch {
    // Diagnostic recording must never prevent a server or install from starting.
  }
  return false;
}

export function joinSpawnedProcess(child: { pid?: number }): void {
  if (child.pid !== undefined && child.pid > 0) joinJobCgroup(child.pid);
}
