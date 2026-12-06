/**
 * @fileoverview 在临时仓库中验证测试残留检查的输出和退出码
 */
import {afterEach, beforeEach, expect, test} from "bun:test";
import {execFileSync, spawnSync} from "node:child_process";
import {mkdirSync, mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const script = join(import.meta.dir, "../scripts/check-repo-clean.ts");
const clean = "No known test fixture traces found in local Git settings or branch tips.\n";
let root: string;
let repo: string;
let env: NodeJS.ProcessEnv;

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "parax-check-repo-"));
    repo = join(root, "repo");
    const home = join(root, "home");
    const tmp = join(root, "tmp");
    for (const dir of [repo, home, tmp]) {
        mkdirSync(dir);
    }
    env = {PATH: process.env.PATH, HOME: home, TMPDIR: tmp};
});

afterEach(() => {
    rmSync(root, {recursive: true, force: true});
});

/**
 * 在夹具仓库执行 Git 命令
 * @param args Git 参数
 */
function git(...args: string[]): string {
    return execFileSync("git", args, {cwd: repo, env, encoding: "utf8"}).trimEnd();
}

/**
 * 在夹具目录运行仓库检查
 */
function checkRepo() {
    return spawnSync(process.execPath, [script], {cwd: repo, env, encoding: "utf8"});
}

test("accepts an empty repository and a clean commit", () => {
    git("init", "-qb", "main");
    expect(checkRepo()).toMatchObject({status: 0, stdout: clean, stderr: ""});
    git("config", "user.name", "Morgan Lee");
    git("config", "user.email", "morgan@example.org");
    git("commit", "--allow-empty", "-qm", "Initial commit");
    expect(checkRepo()).toMatchObject({status: 0, stdout: clean, stderr: ""});
});

test("reports the Git diagnostic outside a repository", () => {
    const query = spawnSync("git", ["config", "--local", "--get", "user.name"], {cwd: repo, env, encoding: "utf8"});
    expect(query.status).toBe(128);
    expect(query.stderr).toContain("fatal:");
    expect(checkRepo()).toMatchObject({status: 1, stdout: "", stderr: query.stderr});
});

test.each([
    ["user.name", "Test User"],
    ["user.name", "parax test"],
    ["user.name", "Decision Fixture"],
    ["user.email", "parax@test.invalid"],
    ["user.email", "t@t"],
    ["user.email", "decision-fixture@example.com"],
    ["diff.external", "elsewhere/uninstalled-diff-viewer"],
])("reports %s=%s without changing it", (key, value) => {
    git("init", "-q");
    git("config", key, value);
    const result = checkRepo();
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(`Local Git setting: ${key}=${value}`);
    expect(result.stderr).toContain("Cleanup commands:");
    expect(result.stderr.split("\n")).toContain(`  git config --local --unset ${key}`);
    expect(git("config", "--local", "--get", key)).toBe(value);
});

test("checks each marker only under its own key", () => {
    git("init", "-q");
    git("config", "user.name", "t@t");
    git("config", "user.email", "fixture");
    git("config", "diff.external", "/nonexistent/differ");
    expect(checkRepo()).toMatchObject({status: 0, stdout: clean, stderr: ""});
});

test.each([
    ["Careful Test", "author@example.org"],
    ["Morgan Lee", "fixture@example.test"],
])("reports the tip author %s <%s> without suggesting branch deletion", (name, email) => {
    git("init", "-qb", "main");
    git("config", "user.name", "Morgan Lee");
    git("config", "user.email", "morgan@example.org");
    git("commit", "--allow-empty", "-qm", "Initial commit");
    git("commit", "--allow-empty", "-qm", "Fixture commit", "--author", `${name} <${email}>`);
    const result = checkRepo();
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(`Inspect the tip commit on main (author: ${name} <${email}>).`);
    expect(result.stderr).not.toContain("git branch -D");
    expect(result.stderr).not.toContain("Cleanup commands:");
    expect(git("show", "-s", "--format=%an <%ae>", "main")).toBe(`${name} <${email}>`);
});
