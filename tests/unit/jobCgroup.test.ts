import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultCommandRunner } from "../../src/install/installers.js";
import {
  getJobCgroupFailureCount,
  joinJobCgroup,
  setJobCgroupEntry,
} from "../../src/job-cgroup.js";

const originalCgroup = process.env.PI_JOB_CGROUP;

afterEach(() => {
  if (originalCgroup === undefined) delete process.env.PI_JOB_CGROUP;
  else process.env.PI_JOB_CGROUP = originalCgroup;
  setJobCgroupEntry(undefined);
  vi.restoreAllMocks();
});

describe("job cgroup routing", () => {
  it("joins a spawned install child to a valid configured cgroup", async () => {
    const cgroup = mkdtempSync(join(tmpdir(), "pi-lsp-cgroup-"));
    const procsFile = join(cgroup, "cgroup.procs");
    writeFileSync(procsFile, "");
    process.env.PI_JOB_CGROUP = cgroup;
    try {
      const result = await defaultCommandRunner({
        command: process.execPath,
        args: ["-e", "process.stdout.write(String(process.pid))"],
      });
      expect(result.code).toBe(0);
      const pid = Number(result.stdout);
      expect(pid).toBeGreaterThan(0);
      expect(readFileSync(procsFile, "utf8")).toBe(`${pid}\n`);
    } finally {
      rmSync(cgroup, { recursive: true, force: true });
    }
  });

  it("does no writes or entries when the environment variable is unset", () => {
    delete process.env.PI_JOB_CGROUP;
    const entries = vi.fn();
    setJobCgroupEntry(entries);
    const before = getJobCgroupFailureCount();
    expect(joinJobCgroup(456)).toBe(false);
    expect(getJobCgroupFailureCount()).toBe(before);
    expect(entries).not.toHaveBeenCalled();
  });

  it("keeps repeated failures logarithmic while counting every failure", () => {
    process.env.PI_JOB_CGROUP = "/invalid/not-used";
    const entries = vi.fn();
    setJobCgroupEntry(entries);
    const before = getJobCgroupFailureCount();
    for (const pid of [456, 457, 458]) {
      expect(joinJobCgroup(pid, { PI_JOB_CGROUP: "user.slice/jobs" })).toBe(false);
    }
    // Rows at occurrences 1 and 2: a missing tier costs O(log n) entries and the
    // last row's count is never stale by more than a factor of two.
    expect(entries).toHaveBeenCalledTimes(2);
    expect(entries).toHaveBeenNthCalledWith(1, "pi-tier-join", {
      pid: 456,
      ok: false,
      reason: "PI_JOB_CGROUP must be an absolute path",
      occurrences: 1,
      failureCount: before + 1,
    });
    expect(entries).toHaveBeenNthCalledWith(2, "pi-tier-join", {
      pid: 457,
      ok: false,
      reason: "PI_JOB_CGROUP must be an absolute path",
      occurrences: 2,
      failureCount: before + 2,
    });
    expect(getJobCgroupFailureCount()).toBe(before + 3);
  });

  it("rejects an existing path that is not a directory", () => {
    const file = join(tmpdir(), `pi-lsp-not-directory-${process.pid}-${Date.now()}`);
    writeFileSync(file, "");
    const entries = vi.fn();
    setJobCgroupEntry(entries);
    const before = getJobCgroupFailureCount();
    try {
      expect(joinJobCgroup(789, { PI_JOB_CGROUP: file })).toBe(false);
      expect(entries).toHaveBeenCalledWith("pi-tier-join", {
        pid: 789,
        ok: false,
        reason: "PI_JOB_CGROUP is not an existing directory",
        occurrences: 1,
        failureCount: before + 1,
      });
    } finally {
      rmSync(file, { force: true });
    }
  });

  it("rejects an absolute path that does not exist", () => {
    const cgroup = join(tmpdir(), `pi-lsp-missing-${process.pid}-${Date.now()}`);
    const entries = vi.fn();
    setJobCgroupEntry(entries);
    const before = getJobCgroupFailureCount();
    expect(joinJobCgroup(789, { PI_JOB_CGROUP: cgroup })).toBe(false);
    expect(entries).toHaveBeenCalledTimes(1);
    expect(entries).toHaveBeenCalledWith("pi-tier-join", {
      pid: 789,
      ok: false,
      reason: "PI_JOB_CGROUP is not an existing directory",
      occurrences: 1,
      failureCount: before + 1,
    });
  });
});
