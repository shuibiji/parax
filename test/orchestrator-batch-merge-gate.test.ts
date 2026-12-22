/**
 * @fileoverview 用临时 Git 仓验证隔离工作树的留场、清理和集成门
 */

import {afterEach, beforeEach, expect, test} from "bun:test";
import {execFileSync} from "node:child_process";
import {
    copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {checkIntegrationGate} from "../lib/orchestrator/batch-merge-gate";
import {cleanupWorktree, createWorktree, inspectWorktree} from "../lib/orchestrator/batch-worktree";

let sandbox: string;
let repoRoot: string;
let worktreePath: string;
let baseSha: string;

/**
 * 在临时仓库执行 Git 命令
 * @param cwd 仓库目录
 * @param args 命令参数
 */
function git(cwd: string, ...args: string[]): string {
    return execFileSync("git", args, {cwd, encoding: "utf8"}).trimEnd();
}

/**
 * 返回当前测试的工作树参数
 */
function worker() {
    return {repoRoot, worktreePath, baseSha, branchName: "task/one"};
}

/**
 * 按指定白名单检查临时工作树
 * @param allowedPaths 允许修改的文件和目录
 */
function gate(...allowedPaths: string[]) {
    return checkIntegrationGate({worktreePath, baseSha, allowedPaths});
}

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "orchestrator-batch-merge-gate-"));
    repoRoot = join(sandbox, "repo");
    worktreePath = join(sandbox, "worker one");
    git(sandbox, "init", "-q", "-b", "main", repoRoot);
    git(repoRoot, "config", "user.name", "Test");
    git(repoRoot, "config", "user.email", "test@example.invalid");
    for (const dir of ["ok", "other", "ok/sub"]) {
        mkdirSync(join(repoRoot, dir));
        for (const file of ["rename", "copy"]) {
            writeFileSync(join(repoRoot, dir, file), `${dir}/${file}\n`);
        }
    }
    git(repoRoot, "add", "--", "ok", "other");
    git(repoRoot, "commit", "-qm", "base");
    baseSha = git(repoRoot, "rev-parse", "HEAD");
});

afterEach(() => {
    rmSync(sandbox, {recursive: true, force: true});
});

test("workers share the requested base and stay until verification or confirmed cancellation", () => {
    const freeze = join(sandbox, "freeze-dir.txt");
    writeFileSync(freeze, "shared\n");
    git(repoRoot, "commit", "-qm", "advance main", "--allow-empty");
    const alias = join(sandbox, "workers");
    symlinkSync(sandbox, alias, "dir");
    const second = {...worker(), branchName: "task/two", worktreePath: join(alias, "two")};
    for (const tree of [worker(), second]) {
        createWorktree(tree);
        expect(inspectWorktree(tree)).toBe(realpathSync(tree.worktreePath));
        expect(git(tree.worktreePath, "rev-parse", "HEAD")).toBe(baseSha);
        expect(git(tree.worktreePath, "branch", "--show-current")).toBe(tree.branchName);
    }
    writeFileSync(join(second.worktreePath, "unfinished"), "work");
    expect(() => cleanupWorktree(worker(), {merged: true, verified: false})).toThrow();
    expect(() => cleanupWorktree(second, {cancelled: true, workersExited: false})).toThrow();
    expect(inspectWorktree(worker())).toBe(realpathSync(worktreePath));
    expect(inspectWorktree(second)).toBe(realpathSync(second.worktreePath));
    cleanupWorktree(worker(), {merged: true, verified: true});
    cleanupWorktree(second, {cancelled: true, workersExited: true});
    expect(existsSync(worktreePath)).toBe(false);
    expect(existsSync(second.worktreePath)).toBe(false);
    expect(git(repoRoot, "worktree", "list", "--porcelain").match(/^worktree /gm)).toHaveLength(1);
    expect(git(repoRoot, "branch", "--format=%(refname:short)")).toBe("main");
    expect(readFileSync(freeze, "utf8")).toBe("shared\n");
});

test("cleanup keeps the registration of an unrelated missing worktree", () => {
    createWorktree(worker());
    const foreign = join(sandbox, "foreign");
    git(repoRoot, "worktree", "add", "-q", "-b", "external", foreign, baseSha);
    rmSync(foreign, {recursive: true});
    cleanupWorktree(worker(), {merged: true, verified: true});
    expect(git(repoRoot, "worktree", "list", "--porcelain")).toContain(`worktree ${foreign}`);
});

test("creation rejects the main tree and its physical descendants", () => {
    const alias = join(sandbox, "alias");
    symlinkSync(repoRoot, alias, "dir");
    for (const path of [repoRoot, join(alias, "nested", "worker")]) {
        expect(() => createWorktree({...worker(), worktreePath: path})).toThrow("overlaps");
    }
});

test("cleanup refuses the main tree, unmanaged trees and a changed branch", () => {
    createWorktree(worker());
    const foreign = join(sandbox, "foreign");
    git(repoRoot, "worktree", "add", "-q", "-b", "external", foreign, baseSha);
    git(worktreePath, "switch", "-qc", "replacement");
    for (const tree of [
        {...worker(), worktreePath: repoRoot, branchName: "main"},
        {...worker(), worktreePath: foreign, branchName: "external"},
        worker(), {...worker(), branchName: "replacement"},
    ]) {
        expect(inspectWorktree(tree)).toBeUndefined();
        expect(() => cleanupWorktree(tree, {merged: true, verified: true})).toThrow("unmanaged");
        expect(existsSync(tree.worktreePath)).toBe(true);
    }
});

test("all four Git layers retain distinct violations and exact names with whitespace and quotes", () => {
    createWorktree(worker());
    const odd = 'ok sibling/中 文"\nfile';
    mkdirSync(join(worktreePath, "ok sibling"));
    const path = "other/copy";
    const file = join(worktreePath, path);
    writeFileSync(file, "committed");
    git(worktreePath, "commit", "-qam", "change");
    writeFileSync(file, "staged");
    git(worktreePath, "add", "--", path);
    writeFileSync(file, "unstaged");
    writeFileSync(join(worktreePath, odd), "new");
    expect(gate("ok/", "other", "../other/", file)).toEqual({
        ok: false,
        violations: [
            {source: "committed", path, reason: "outside_allowed_paths"},
            {source: "staged", path, reason: "outside_allowed_paths"},
            {source: "unstaged", path, reason: "outside_allowed_paths"},
            {source: "untracked", path: odd, reason: "outside_allowed_paths"},
        ],
    });
    expect(gate("./other/", odd)).toEqual({ok: true, violations: []});
    expect(inspectWorktree(worker())).toBe(realpathSync(worktreePath));
});

test("renames and copies from unchanged sources check both ends in each diff", () => {
    createWorktree(worker());
    const added: string[] = [];
    for (const [from, to] of [["ok", "other"], ["other", "ok"]] as const) {
        renameSync(join(worktreePath, from, "rename"), join(worktreePath, to, "moved"));
        copyFileSync(join(worktreePath, from, "copy"), join(worktreePath, to, "copied"));
        added.push(`${to}/moved`, `${to}/copied`);
    }
    git(worktreePath, "add", "-N", "--", ...added);
    for (const source of ["unstaged", "staged", "committed"] as const) {
        if (source === "staged") {
            git(worktreePath, "add", "--", "ok", "other");
        } else if (source === "committed") {
            git(worktreePath, "commit", "-qm", "move and copy");
        }
        const result = gate("ok/");
        expect(result.ok).toBe(false);
        expect(result.violations).toHaveLength(4);
        for (const name of ["rename", "moved", "copy", "copied"]) {
            expect(result.violations).toContainEqual({source, path: `other/${name}`, reason: "outside_allowed_paths"});
        }
        expect(gate("ok/", "other/")).toEqual({ok: true, violations: []});
    }
});

test("physical boundaries cover existing, dangling and parent links even for deleted children", () => {
    createWorktree(worker());
    const ok = join(worktreePath, "ok");
    symlinkSync("copy", join(ok, "inside"));
    symlinkSync("sub/missing", join(ok, "pending"));
    expect(gate("ok/").ok).toBe(true);
    symlinkSync(join(repoRoot, "ok/copy"), join(ok, "outside"));
    symlinkSync("../../absent", join(ok, "dangling"));
    rmSync(join(ok, "sub"), {recursive: true});
    symlinkSync(repoRoot, join(ok, "sub"), "dir");
    const result = gate("ok/");
    expect(result.ok).toBe(false);
    for (const path of ["ok/outside", "ok/dangling", "ok/pending", "ok/sub"]) {
        expect(result.violations).toContainEqual({source: "untracked", path, reason: "symlink_escape"});
    }
    expect(result.violations).toContainEqual({source: "unstaged", path: "ok/sub/copy", reason: "symlink_escape"});
});

test("an explicit allowlist entry never unlocks paid test paths or their aliases", () => {
    createWorktree(worker());
    const path = "test/skill-e2e-fake.test.ts";
    mkdirSync(join(worktreePath, "test"));
    writeFileSync(join(worktreePath, path), "fixture");
    symlinkSync(path, join(worktreePath, "alias"));
    expect(gate(path, "alias")).toEqual({
        ok: false,
        violations: [
            {source: "untracked", path: "alias", reason: "locked_paid_test"},
            {source: "untracked", path, reason: "locked_paid_test"},
        ],
    });
});

test("committed and staged links remain visible after a later deletion or replacement", () => {
    createWorktree(worker());
    const committed = "ok/committed link";
    const staged = "ok/staged\nlink";
    symlinkSync("../../outside", join(worktreePath, committed));
    git(worktreePath, "add", "--", committed);
    git(worktreePath, "commit", "-qm", "add link");
    rmSync(join(worktreePath, committed));
    symlinkSync(join(repoRoot, "other"), join(worktreePath, staged));
    git(worktreePath, "add", "--", staged);
    rmSync(join(worktreePath, staged));
    writeFileSync(join(worktreePath, staged), "replacement");
    expect(gate("ok/")).toEqual({
        ok: false,
        violations: [
            {source: "committed", path: committed, reason: "symlink_escape"},
            {source: "staged", path: staged, reason: "symlink_escape"},
        ],
    });
});

test("a symlink loop does not interrupt the list of disallowed paths", () => {
    createWorktree(worker());
    symlinkSync("a", join(worktreePath, "other/a"));
    writeFileSync(join(worktreePath, "other/b"), "extra");
    expect(gate("ok/")).toEqual({
        ok: false,
        violations: [
            {source: "untracked", path: "other/a", reason: "outside_allowed_paths"},
            {source: "untracked", path: "other/b", reason: "outside_allowed_paths"},
        ],
    });
    git(worktreePath, "add", "--", "other/a");
    rmSync(join(worktreePath, "other/a"));
    expect(gate("other/")).toEqual({
        ok: false,
        violations: [{source: "staged", path: "other/a", reason: "symlink_loop"}],
    });
});

test("a committed link follows its parent link in the same snapshot", () => {
    symlinkSync("../../outside", join(repoRoot, "ok/parent"));
    git(repoRoot, "add", "--", "ok/parent");
    git(repoRoot, "commit", "-qm", "base link");
    baseSha = git(repoRoot, "rev-parse", "HEAD");
    createWorktree(worker());
    symlinkSync("parent/child", join(worktreePath, "ok/link"));
    git(worktreePath, "add", "--", "ok/link");
    git(worktreePath, "commit", "-qm", "linked child");
    rmSync(join(worktreePath, "ok/parent"));
    expect(gate("ok/")).toEqual({
        ok: false,
        violations: [{source: "committed", path: "ok/link", reason: "symlink_escape"}],
    });
});

test("a later directory link cannot redirect the committed link target", () => {
    createWorktree(worker());
    const ok = join(worktreePath, "ok");
    symlinkSync("sub/../../..", join(ok, "link"));
    git(worktreePath, "add", "--", "ok/link");
    git(worktreePath, "commit", "-qm", "linked directory");
    mkdirSync(join(ok, "deep"));
    renameSync(join(ok, "sub"), join(ok, "deep/sub"));
    symlinkSync("deep/sub", join(ok, "sub"), "dir");
    expect(gate("ok/")).toEqual({
        ok: false,
        violations: [{source: "committed", path: "ok/link", reason: "symlink_escape"}],
    });
});

test("a dangling target below a regular file retains the full violation list", () => {
    createWorktree(worker());
    symlinkSync("../../repo/ok/copy/child", join(worktreePath, "ok/bad"));
    writeFileSync(join(worktreePath, "other/extra"), "extra");
    expect(gate("ok/")).toEqual({
        ok: false,
        violations: [
            {source: "untracked", path: "ok/bad", reason: "symlink_escape"},
            {source: "untracked", path: "other/extra", reason: "outside_allowed_paths"},
        ],
    });
});

test("deleted children retain the staged parent link after it leaves the disk", () => {
    createWorktree(worker());
    const sub = join(worktreePath, "ok/sub");
    rmSync(sub, {recursive: true});
    symlinkSync(repoRoot, sub, "dir");
    git(worktreePath, "add", "--", "ok");
    rmSync(sub);
    const result = gate("ok/");
    expect(result.ok).toBe(false);
    for (const path of ["ok/sub", "ok/sub/copy", "ok/sub/rename"]) {
        expect(result.violations).toContainEqual({source: "staged", path, reason: "symlink_escape"});
    }
});

test("a staged absolute link through the worker entry resolves inside the tree", () => {
    const alias = join(sandbox, "workers");
    symlinkSync(sandbox, alias, "dir");
    worktreePath = join(alias, "two");
    createWorktree(worker());
    symlinkSync(join(worktreePath, "ok/copy"), join(worktreePath, "ok/link"));
    git(worktreePath, "add", "--", "ok/link");
    expect(gate("ok/")).toEqual({ok: true, violations: []});
});

test("unmerged index links retain path checks without a resolved index entry", () => {
    createWorktree(worker());
    const path = "other/choice";
    for (const dir of [repoRoot, worktreePath]) {
        symlinkSync(dir === repoRoot ? "copy" : "rename", join(dir, path));
        git(dir, "add", "--", path);
        git(dir, "commit", "-qm", "link choice");
    }
    git(worktreePath, "read-tree", "-m", baseSha, "HEAD", "main");
    expect(git(worktreePath, "ls-files", "--unmerged", "--", path)).toContain(path);
    writeFileSync(join(worktreePath, "other/extra"), "extra");
    const result = gate("ok/");
    expect(result.violations).toContainEqual({source: "staged", path, reason: "outside_allowed_paths"});
    expect(result.violations).toContainEqual({source: "untracked", path: "other/extra", reason: "outside_allowed_paths"});
});

test("a working tree loop preserves the committed escape reason", () => {
    createWorktree(worker());
    const path = "ok/a";
    symlinkSync("../../outside", join(worktreePath, path));
    git(worktreePath, "add", "--", path);
    git(worktreePath, "commit", "-qm", "outside link");
    rmSync(join(worktreePath, path));
    symlinkSync("a", join(worktreePath, path));
    expect(gate("ok/")).toEqual({
        ok: false,
        violations: [
            {source: "committed", path, reason: "symlink_escape"},
            {source: "unstaged", path, reason: "symlink_loop"},
        ],
    });
});
