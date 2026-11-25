/**
 * @fileoverview 验证评审实际补丁、未跟踪清单和读取失败的范围
 */
import {afterEach, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {caseReviewBlock} from "./helpers/case-review-fixture.ts";

const file = join(import.meta.dir, "../skills/review/SKILL.md");
const dirs: string[] = [];

/**
 * 创建含初始提交的隔离仓库
 */
function fixture() {
    const dir = mkdtempSync(join(tmpdir(), "review range "));
    dirs.push(dir);
    const repo = join(dir, "repo");
    mkdirSync(repo);
    /**
     * 执行夹具仓库命令
     * @param args Git 参数
     */
    function git(...args: string[]) {
        const result = spawnSync("git", args, {cwd: repo, encoding: "utf8"});
        expect(result.status, result.stderr).toBe(0);
    }
    git("init", "-q", "-b", "main");
    git("config", "user.name", "Fixture");
    git("config", "user.email", "fixture@example.test");
    writeFileSync(join(repo, "tracked"), "base\n");
    git("add", "tracked");
    git("commit", "-qm", "baseline");
    return {repo, dir, git};
}

/**
 * 执行入口使用的完整范围判定
 * @param fx 夹具仓库
 * @param base 基线分支
 * @param env 附加环境
 */
function target(fx: ReturnType<typeof fixture>, base = "main", env: NodeJS.ProcessEnv = {}) {
    const block = caseReviewBlock(file, "inventory=partial").replaceAll("<base>", base);
    return spawnSync("bash", ["-eu", "-o", "pipefail", "-c", block], {cwd: fx.repo, env: {...process.env, ...env}, encoding: "utf8"});
}

afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, {recursive: true, force: true});
    }
});

test("a clean base has no target; a feature patch includes commits, index, worktree and untracked paths", () => {
    const fx = fixture();
    const clean = target(fx);
    expect(clean.status).toBe(0);
    expect(clean.stdout).toContain("TRACKED: none | UNTRACKED: none | INVENTORY: complete");
    fx.git("checkout", "-qb", "feature");
    writeFileSync(join(fx.repo, "committed"), "branch change\n");
    fx.git("add", "committed");
    fx.git("commit", "-qm", "new behavior");
    writeFileSync(join(fx.repo, "staged"), "index change\n");
    fx.git("add", "staged");
    writeFileSync(join(fx.repo, "tracked"), "worktree change\n");
    writeFileSync(join(fx.repo, "new file"), "additional behavior\n");
    const result = target(fx);
    expect(result.status, result.stderr).toBe(0);
    for (const value of ["+branch change", "+index change", "+worktree change", "UNTRACKED_PATH: new\\ file", "TRACKED: changed | UNTRACKED: changed | INVENTORY: complete"]) {
        expect(result.stdout).toContain(value);
    }
});

test("starting below the repository root still finds untracked work elsewhere", () => {
    const fx = fixture();
    const nested = join(fx.repo, "nested");
    mkdirSync(nested);
    writeFileSync(join(fx.repo, "outside"), "change\n");
    const result = target({...fx, repo: nested});
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("UNTRACKED_PATH: outside");
});

test("unknown base retains the real diagnostic and independent untracked inventory", () => {
    const fx = fixture();
    writeFileSync(join(fx.repo, "untracked"), "changed\n");
    const result = target(fx, "absent");
    expect(result.stderr).toContain("absent");
    expect(result.stdout).toContain("TRACKED: unknown | UNTRACKED: changed | INVENTORY: complete");
});

test.each(["diff", "ls-files"])("a failed %s command does not produce an empty review", (stage) => {
    const fx = fixture();
    const bin = join(fx.dir, "bin");
    mkdirSync(bin);
    const real = spawnSync("sh", ["-c", "command -v git"], {encoding: "utf8"}).stdout.trim();
    writeFileSync(join(bin, "git"), `#!/bin/sh\nif [ "$1" = "$FAIL_STAGE" ]; then\n  printf 'fixture read failure: %s\\n' "$1" >&2\n  exit 42\nfi\nexec "$REAL_GIT" "$@"\n`, {mode: 0o755});
    const result = target(fx, "main", {PATH: `${bin}:${process.env.PATH}`, REAL_GIT: real, FAIL_STAGE: stage});
    expect(result.stderr).toContain(`fixture read failure: ${stage}`);
    expect(result.stdout).toContain(stage === "diff" ? "TRACKED: unknown" : "INVENTORY: partial");
    expect(result.stdout).toContain("REVIEW_DIFF_UNRESOLVABLE");
});

test("the target and three section pointers precede their consuming steps", () => {
    const source = readFileSync(file, "utf8");
    const order = ["## Section index", "## Step 0", "inventory=partial", "Read `${PARAX_ROOT}/skills/review/sections/plan-completion.md`", "## Step 1", "### Optional PR feedback: prepare", "### Advisory checks", "### 2.3 Critical pass", "## Confidence Calibration", "Read `${PARAX_ROOT}/skills/review/sections/quality-checks.md`", "### 2.5 Fix-First", "### 2.6 Evidence gate", "### Optional PR feedback: disposition", "### 2.7 TODOs", "### 2.8 Documentation", "Read `${PARAX_ROOT}/skills/review/sections/adversarial.md`", "## Step 3", "## Step 4", '"$REVIEW_RECORD"', "## Step 5"];
    let previous = -1;
    for (const marker of order) {
        const at = source.indexOf(marker, previous + 1);
        expect(at, marker).toBeGreaterThan(previous);
        previous = at;
    }
    expect(source).not.toContain("PLAN_SNAPSHOT.caseReport");
});
