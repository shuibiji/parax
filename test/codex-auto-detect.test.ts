/**
 * @fileoverview /codex 光秃秃模式探测:有改动 → review,没有 → ask。
 * 纯逻辑(注入 diffFn)+ 真实临时仓集成(实跑 git diff,验两点写法覆盖分支 commit)。
 */
import { describe, expect, test } from "bun:test";
import { execSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { autoDetectAction } from "../bin/sf-codex-detect.ts";

describe("autoDetectAction(注入 diffFn)", () => {
  test("diff 非空 → review", () => {
    const r = autoDetectAction(() => " file.ts | 3 +++");
    expect(r.diff_exists).toBe(true);
    expect(r.suggested_mode).toBe("review");
  });
  test("diff 空 → ask", () => {
    const r = autoDetectAction(() => "");
    expect(r.diff_exists).toBe(false);
    expect(r.suggested_mode).toBe("ask");
  });
  test("diffFn 抛错(无 git)→ 当无改动 → ask", () => {
    const r = autoDetectAction(() => { throw new Error("no git"); });
    expect(r.diff_exists).toBe(false);
    expect(r.suggested_mode).toBe("ask");
  });
  test("suggested_mode 只可能是 review | ask", () => {
    for (const out of [" x | 1 +", ""]) {
      expect(["review", "ask"]).toContain(autoDetectAction(() => out).suggested_mode);
    }
  });
});

describe("真实仓集成(实跑默认 diff 探测)", () => {
  const DETECT = join(import.meta.dir, "..", "bin", "sf-codex-detect.ts");

  /** 在给定 cwd 跑探测器,返回解析后的结果。 */
  function runIn(cwd: string): { diff_exists: boolean; suggested_mode: string } {
    const out = execSync(`bun ${DETECT}`, { cwd, encoding: "utf8" });
    return JSON.parse(out);
  }

  function git(cwd: string, cmd: string): void {
    execSync(`git ${cmd}`, { cwd, stdio: ["ignore", "ignore", "ignore"] });
  }

  test("分支上有 commit(工作树干净)→ diff_exists, review", () => {
    const dir = mkdtempSync(join(tmpdir(), "sf-detect-"));
    try {
      git(dir, "init -q");
      git(dir, "config user.email t@t.t");
      git(dir, "config user.name t");
      writeFileSync(join(dir, "a.txt"), "base\n");
      git(dir, "add a.txt");
      git(dir, "commit -qm init");
      git(dir, "branch -m main");
      git(dir, "checkout -qb feature");
      writeFileSync(join(dir, "a.txt"), "base\nbranch work\n");
      git(dir, "commit -qam work"); // 已提交在分支上,工作树干净
      const r = runIn(dir);
      expect(r.diff_exists).toBe(true);
      expect(r.suggested_mode).toBe("review");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("干净仓库(无分支改动)→ ask", () => {
    const dir = mkdtempSync(join(tmpdir(), "sf-detect-"));
    try {
      git(dir, "init -q");
      git(dir, "config user.email t@t.t");
      git(dir, "config user.name t");
      writeFileSync(join(dir, "a.txt"), "base\n");
      git(dir, "add a.txt");
      git(dir, "commit -qm init");
      git(dir, "branch -m main");
      const r = runIn(dir);
      expect(r.diff_exists).toBe(false);
      expect(r.suggested_mode).toBe("ask");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
