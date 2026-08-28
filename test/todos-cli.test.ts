/**
 * @fileoverview 验证共享待办命令的解析、写入和路径边界
 */
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

import {parseTodosArgv} from "../bin/parax-todos.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-todos.ts");
const dirs: string[] = [];

type Result = {status: number; stdout: string; stderr: string};

/**
 * 创建隔离待办仓库
 * @returns 仓库、HOME 和目标路径
 */
function fixture(): {repo: string; home: string; target: string} {
    const dir = mkdtempSync(join(tmpdir(), "parax-todos-cli-"));
    dirs.push(dir);
    const repo = join(dir, "repo");
    const home = join(dir, "home");
    Bun.spawnSync(["mkdir", "-p", repo, home]);
    const initialized = Bun.spawnSync(["git", "init", "-q", repo], {stderr: "pipe"});
    expect(initialized.exitCode, initialized.stderr.toString()).toBe(0);
    const target = join(repo, "TODOS.md");
    return {repo, home, target};
}

/**
 * 运行待办命令
 * @param fx 隔离夹具
 * @param args 命令参数
 * @param input 标准输入
 * @returns 命令结果
 */
function run(
    fx: {repo: string; home: string},
    args: string[],
    input?: unknown,
): Result {
    const result = spawnSync("bun", [CLI, ...args], {
        cwd: fx.repo,
        encoding: "utf8",
        timeout: 20_000,
        input: input === undefined ? undefined : typeof input === "string" ? input : JSON.stringify(input),
        env: {...process.env, HOME: fx.home, PARAX_STATE_ROOT: join(fx.home, ".parax")},
    });
    return {status: result.status ?? -1, stdout: result.stdout ?? "", stderr: result.stderr ?? ""};
}

/**
 * 构建完整待办项
 * @returns 待办字段
 */
function item(): Record<string, string> {
    return {
        component: "Review",
        title: "Preserve the recovery marker",
        what: "Keep the selected recovery marker stable.",
        why: "A changed marker would detach the work from its source decision.",
        context: "The review workflow records this after an explicit Add decision.",
        effort: "S",
        priority: "P1",
        sourceKey: "review:main:T7",
    };
}

afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("TODOS CLI", () => {
    test("parses only the six documented commands and their path flags", () => {
        expect(parseTodosArgv(["check"])).toEqual({ok: true, value: {command: "check", target: undefined, staged: undefined}});
        expect(parseTodosArgv(["check", "--target", "TODOS.md"]))
            .toEqual({ok: true, value: {command: "check", target: "TODOS.md", staged: undefined}});
        expect(parseTodosArgv(["replace", "--staged", "staged.md"]))
            .toEqual({ok: true, value: {command: "replace", target: undefined, staged: "staged.md"}});
        expect(parseTodosArgv(["add", "--target", "TODOS.md"])).toMatchObject({ok: false});
        expect(parseTodosArgv(["unknown"])).toMatchObject({ok: false});
        expect(parseTodosArgv(["add", "extra"])).toMatchObject({ok: false});
        expect(parseTodosArgv(["replace"])).toMatchObject({ok: false});
    });

    test("creates, reads, annotates, completes, and counts through real subprocesses", () => {
        const fx = fixture();
        expect(run(fx, ["check"])).toMatchObject({status: 3});

        const added = run(fx, ["add"], item());
        expect(added.status, `${added.stdout}\n${added.stderr}`).toBe(0);
        const id = (JSON.parse(added.stdout) as {id: string}).id;
        expect(readFileSync(fx.target, "utf8")).toContain(`parax-todo-id: ${id}`);

        const checked = run(fx, ["check"]);
        expect(checked.status).toBe(0);
        expect(JSON.parse(checked.stdout)).toMatchObject({status: "canonical"});

        const fixed = run(fx, ["annotate-fixed"], {
            id,
            skill: "review",
            branch: "feature/recovery",
            date: "2026-08-24",
        });
        expect(fixed.status, fixed.stderr).toBe(0);
        expect(readFileSync(fx.target, "utf8")).toContain("pending ship");

        const completed = run(fx, ["complete"], {id, version: "2.4.1", date: "2026-08-25"});
        expect(completed.status, completed.stderr).toBe(0);
        expect(readFileSync(fx.target, "utf8")).toContain("**Completed:** v2.4.1 (2026-08-25)");
        expect(JSON.parse(run(fx, ["stats"]).stdout)).toMatchObject({open: 0, completed: 1});
    });

    test("serializes TODO read-modify-write operations", async () => {
        const fx = fixture();
        const lockPath = `${fx.target}.lock`;
        mkdirSync(lockPath);
        writeFileSync(join(lockPath, "owner.json"), `${JSON.stringify({
            pid: process.pid,
            token: "todos-cli-test",
            createdAt: Date.now(),
        })}\n`);
        const child = Bun.spawn([process.execPath, CLI, "add"], {
            cwd: fx.repo,
            env: {...process.env, HOME: fx.home, PARAX_STATE_ROOT: join(fx.home, ".parax")},
            stdin: "pipe",
            stdout: "pipe",
            stderr: "pipe",
        });
        child.stdin.write(JSON.stringify(item()));
        child.stdin.end();
        const error = new Response(child.stderr).text();
        try {
            const state = await Promise.race([
                child.exited.then(() => "exited" as const),
                Bun.sleep(100).then(() => "waiting" as const),
            ]);
            expect(state).toBe("waiting");
        } finally {
            rmSync(lockPath, {recursive: true, force: true});
        }
        expect(await child.exited, await error).toBe(0);
        expect(readFileSync(fx.target, "utf8")).toContain("Preserve the recovery marker");
    });

    test("rejects malformed JSON and unknown fields before writing", () => {
        const fx = fixture();
        expect(run(fx, ["add"], "{").status).toBe(2);
        expect(run(fx, ["add"], {...item(), surprise: "no"}).status).toBe(2);
        expect(run(fx, ["add"], {...item(), priority: 1}).status).toBe(2);
        expect(existsSync(fx.target)).toBe(false);
    });

    test("never resolves a target or staged file outside the repository", () => {
        const fx = fixture();
        const outside = join(fx.home, "outside.md");
        writeFileSync(outside, "# TODOS\n\n## Completed\n");
        expect(run(fx, ["add", "--target", outside], item())).toMatchObject({status: 2});
        expect(readFileSync(outside, "utf8")).toBe("# TODOS\n\n## Completed\n");

        const linked = join(fx.repo, "linked.md");
        symlinkSync(outside, linked);
        expect(run(fx, ["check", "--target", linked])).toMatchObject({status: 2});
        expect(run(fx, ["replace", "--staged", outside])).toMatchObject({status: 2});
    });

    test("replaces only from one validated staged file and preserves failures", () => {
        const fx = fixture();
        const legacy = "# TODO\n\n- [ ] keep this item\n";
        writeFileSync(fx.target, legacy);
        const disorganized = run(fx, ["check"]);
        expect(disorganized.status).toBe(4);
        expect(JSON.parse(disorganized.stdout)).toMatchObject({status: "disorganized"});

        const invalid = join(fx.repo, "invalid.md");
        writeFileSync(invalid, "# TODOS\n\n## Review\n\n### No marker\n\n## Completed\n");
        expect(run(fx, ["replace", "--staged", invalid]).status).toBe(2);
        expect(readFileSync(fx.target, "utf8")).toBe(legacy);

        const stagedRepo = fixture();
        expect(run(stagedRepo, ["add"], item()).status).toBe(0);
        const staged = join(fx.repo, "staged.md");
        writeFileSync(staged, readFileSync(stagedRepo.target, "utf8"));
        const replaced = run(fx, ["replace", "--staged", staged]);
        expect(replaced.status, replaced.stderr).toBe(0);
        expect(readFileSync(fx.target, "utf8")).toBe(readFileSync(staged, "utf8"));
    });

    test("distinguishes an invalid canonical file from a disorganized layout", () => {
        const fx = fixture();
        writeFileSync(fx.target, "# TODOS\n\n## Review\n\n### Missing marker\n\n## Completed\n");
        const checked = run(fx, ["check"]);
        expect(checked.status).toBe(5);
        expect(JSON.parse(checked.stdout)).toMatchObject({status: "invalid"});
    });
});
