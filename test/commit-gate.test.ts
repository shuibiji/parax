// commit-gate.test.ts — sf-commit-gate 提交闸:extractTaskId 纯逻辑 + CLI 全出口黑盒。
// CLI 用例:HOME 指向临时台账,cwd 指向临时 git 仓,逐一踩 exit 0/1/2 的每个分支。
import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { extractTaskId } from "../bin/sf-commit-gate.ts";
import type { Task } from "../lib/tasks.ts";

const BIN = join(import.meta.dir, "..", "bin", "sf-commit-gate.ts");
const SLUG = "commit-gate-proj";
const REQ = "wjq-FEAT-20260612-101010";

describe("extractTaskId(纯逻辑)", () => {
  test("提交信息带 [需求号-Tnnn] → 提出任务号", () => {
    expect(extractTaskId(`feat: x [${REQ}-T003]`, REQ)).toBe("T003");
  });
  test("无标记 → null", () => {
    expect(extractTaskId("feat: x", REQ)).toBeNull();
  });
  test("需求号按字面匹配,别的需求号的标记不算", () => {
    expect(extractTaskId("[wjq-FEAT-20990101-000000-T001] x", REQ)).toBeNull();
  });
});

describe("CLI 全出口", () => {
  const row = (over: Partial<Task> = {}): Task => ({
    id: "T001", task_name: "x", task_type: "feature", track: "code",
    group: "g1", branch: null, dt: "20260612-101010", updated: "20260612-101010",
    deps: [], files: ["a.ts"], verify: ["bun test"], why: "w", status: "implement", note: null,
    ...over,
  });

  /** 临时 HOME(可选台账)+ 临时 git 仓(暂存指定文件)+ 提交信息文件。 */
  function setup(opts: { ledger?: string; staged?: string[]; msg?: string }): { home: string; repo: string; msgFile: string } {
    const home = mkdtempSync(join(tmpdir(), "sf-cg-home-"));
    if (opts.ledger !== undefined) {
      const reqDir = join(home, ".strictest-father", "projects", SLUG, REQ);
      mkdirSync(reqDir, { recursive: true });
      writeFileSync(join(reqDir, "tasks.jsonl"), opts.ledger, "utf8");
    }
    const repo = mkdtempSync(join(tmpdir(), "sf-cg-repo-"));
    spawnSync("git", ["init", "-q"], { cwd: repo });
    spawnSync("git", ["config", "user.email", "t@t"], { cwd: repo });
    spawnSync("git", ["config", "user.name", "t"], { cwd: repo });
    for (const f of opts.staged ?? []) {
      writeFileSync(join(repo, f), "x\n", "utf8");
      spawnSync("git", ["add", f], { cwd: repo });
    }
    const msgFile = join(repo, ".git", "COMMIT_EDITMSG");
    writeFileSync(msgFile, opts.msg ?? `feat: x [${REQ}-T001]\n`, "utf8");
    return { home, repo, msgFile };
  }

  function run(s: { home: string; repo: string; msgFile: string }): { code: number; err: string } {
    const r = spawnSync("bun", [BIN, SLUG, REQ, s.msgFile], {
      cwd: s.repo, encoding: "utf8",
      env: { ...process.env, HOME: s.home },
    });
    return { code: r.status ?? -1, err: r.stderr };
  }

  const cleanup = (s: { home: string; repo: string }): void => {
    rmSync(s.home, { recursive: true, force: true });
    rmSync(s.repo, { recursive: true, force: true });
  };

  test("标记 + implement 档 + 暂存都在 files[] 内 → exit 0 放行", () => {
    const s = setup({ ledger: JSON.stringify(row()) + "\n", staged: ["a.ts"] });
    try { expect(run(s).code).toBe(0); } finally { cleanup(s); }
  });
  test("提交信息无任务标记 → exit 1", () => {
    const s = setup({ ledger: JSON.stringify(row()) + "\n", staged: ["a.ts"], msg: "feat: no tag\n" });
    try {
      const r = run(s);
      expect(r.code).toBe(1);
      expect(r.err).toContain("task tag");
    } finally { cleanup(s); }
  });
  test("提交信息文件读不了 → exit 2", () => {
    const s = setup({ ledger: JSON.stringify(row()) + "\n" });
    try {
      const r = spawnSync("bun", [BIN, SLUG, REQ, "/no/such/msg"], {
        cwd: s.repo, encoding: "utf8", env: { ...process.env, HOME: s.home },
      });
      expect(r.status).toBe(2);
    } finally { cleanup(s); }
  });
  test("台账不存在 → exit 2", () => {
    const s = setup({ staged: ["a.ts"] });
    try {
      const r = run(s);
      expect(r.code).toBe(2);
      expect(r.err).toContain("ledger not found");
    } finally { cleanup(s); }
  });
  test("台账有坏行 → exit 2(写闸宁卡不放)", () => {
    const s = setup({ ledger: JSON.stringify(row()) + "\n{broken\n", staged: ["a.ts"] });
    try {
      const r = run(s);
      expect(r.code).toBe(2);
      expect(r.err).toContain("corrupted");
    } finally { cleanup(s); }
  });
  test("标记的任务不在台账 → exit 1", () => {
    const s = setup({ ledger: JSON.stringify(row({ id: "T002" })) + "\n", staged: ["a.ts"] });
    try {
      const r = run(s);
      expect(r.code).toBe(1);
      expect(r.err).toContain("not in ledger");
    } finally { cleanup(s); }
  });
  test("任务档不是 implement → exit 1(先认领再提交)", () => {
    const s = setup({ ledger: JSON.stringify(row({ status: "todo" })) + "\n", staged: ["a.ts"] });
    try {
      const r = run(s);
      expect(r.code).toBe(1);
      expect(r.err).toContain("claim it first");
    } finally { cleanup(s); }
  });
  test("暂存了 files[] 之外的文件 → exit 1 + 点名越界文件", () => {
    const s = setup({ ledger: JSON.stringify(row()) + "\n", staged: ["a.ts", "b.ts"] });
    try {
      const r = run(s);
      expect(r.code).toBe(1);
      expect(r.err).toContain("b.ts");
    } finally { cleanup(s); }
  });
});
