/**
 * @fileoverview 验证上下文保存的真实命令、Git 采集、文件追加和直接读取
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";
import type {ContextCheckpoint, ContextCheckpointInput} from "../lib/context-checkpoint.ts";
import {canRevokeReads} from "./helpers/fs-caps.ts";
import {getHostConfig} from "../hosts";
import {buildExternalSkill, renderTemplate, skillPreambleContractErrors} from "../scripts/gen-skill-docs.ts";
import {rewriteClaudeSkillInvocations} from "../scripts/host-docs.ts";

import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin/parax-context-checkpoint.ts");
const TEMPLATE = join(ROOT, "skills/context-save/SKILL.md.tmpl");
const SLUG = "fixture";
const INSTANT = "2026-08-12T12:00:00.000Z";
let home = "";
let workdir = UNINITIALIZED_DIR;
let stateRoot = "";
let preload = "";

interface CommandResult {
    status: number;
    stdout: string;
    stderr: string;
}
interface SaveResult {
    changed: boolean;
    path: string;
    checkpoint: ContextCheckpoint;
}

/**
 * 返回完整的检查点目录
 */
function checkpointDir(): string {
    return join(stateRoot, "projects", SLUG, "checkpoints");
}

/**
 * 返回已采集状态和完整语义输入
 * @param overrides 覆盖字段
 */
function input(overrides: Partial<ContextCheckpointInput> = {}): ContextCheckpointInput {
    return {
        title: "Authentication refactor", branch: "main", files_modified: [],
        summary: "The authentication flow is partially implemented.",
        decisions_made: "- Keep session validation at the service boundary.",
        remaining_work: "1. Add the expired-session case.",
        notes: "- The external review timed out once.", ...overrides,
    };
}

/**
 * 返回当前测试独有的运行环境
 * @param overrides 环境覆盖值
 */
function environment(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
    return {...process.env, HOME: home, TMPDIR: home, PARAX_STATE_ROOT: stateRoot,
        PARAX_PROJECT_SLUG: SLUG, SLUG: undefined, FIXTURE_TIME: INSTANT, FIXTURE_FAULT: undefined, ...overrides};
}

/**
 * 在测试工作目录执行命令
 * @param args 命令和参数
 * @param overrides 环境覆盖值
 */
function command(args: string[], overrides: NodeJS.ProcessEnv = {}): CommandResult {
    if (!existsSync(workdir) || !workdir.startsWith(home)) {
        throw new Error("Fixture working directory is not isolated");
    }
    const result = Bun.spawnSync(args, {cwd: workdir, env: environment(overrides), stdin: "ignore", stdout: "pipe", stderr: "pipe"});
    return {status: result.exitCode, stdout: result.stdout.toString().trim(), stderr: result.stderr.toString().trim()};
}

/**
 * 在隔离仓库里执行 Git 命令
 * @param args Git 参数
 */
function git(...args: string[]): string {
    const result = command(["git", "-C", workdir, ...args]);
    expect(result.status, result.stderr).toBe(0);
    return result.stdout;
}

/**
 * 创建本次保存的私有输入
 * @param body 输入值
 */
function inputFile(body: unknown): string {
    const path = join(home, `input-${crypto.randomUUID()}.json`);
    writeFileSync(path, `${JSON.stringify(body)}\n`, {mode: 0o600});
    return path;
}

/**
 * 执行真实检查点入口
 * @param args 命令参数
 * @param body 可选保存输入
 * @param overrides 环境覆盖值
 */
function run(args: string[], body?: unknown, overrides: NodeJS.ProcessEnv = {}): CommandResult {
    return command([process.execPath, "--preload", preload, CLI, ...args, ...(body === undefined ? [] : [inputFile(body)])], overrides);
}

/**
 * 保存并返回真实读回结果
 * @param body 保存输入
 * @param overrides 环境覆盖值
 */
function save(body: ContextCheckpointInput = input(), overrides: NodeJS.ProcessEnv = {}): SaveResult {
    const result = run(["save"], body, overrides);
    expect(result.status, result.stderr).toBe(0);
    return JSON.parse(result.stdout) as SaveResult;
}

/**
 * 取出模板指定小节的第一个 Bash 块
 * @param heading 小节标题
 */
function script(heading: string): string {
    const text = readFileSync(TEMPLATE, "utf8");
    expect(text.split(heading)).toHaveLength(2);
    const block = text.slice(text.indexOf(heading)).match(/```bash\n([\s\S]*?)```/);
    expect(block).not.toBeNull();
    return block![1]!;
}

/**
 * 执行模板中的生产代码块
 * @param heading 小节标题
 * @param overrides 环境覆盖值
 */
function execute(heading: string, overrides: NodeJS.ProcessEnv = {}): CommandResult {
    return command(["bash", "-c", script(heading)], {PARAX_ROOT: ROOT, ...overrides});
}

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-context-home-"));
    workdir = join(home, "repo");
    mkdirSync(workdir);
    stateRoot = join(home, "state");
    preload = join(home, "clock-and-failure.ts");
    writeFileSync(preload, `/**
 * @fileoverview 为检查点子进程固定时间，并在指定文件操作处模拟失败
 */
import {mock} from "bun:test";
const NativeDate = Date;
/**
 * 仅固定无参数构造的保存时间，锁的等待时钟仍使用真实时间
 */
class FixtureDate extends NativeDate {
    /**
     * 构造测试日期
     * @param args 原始日期参数
     */
    constructor(...args) {
        super(...(args.length ? args : [process.env.FIXTURE_TIME || NativeDate.now()]));
    }
}
globalThis.Date = FixtureDate;
const fs = await import("node:fs");
const stage = process.env.FIXTURE_FAULT;
const cryptoModule = await import("node:crypto");
const originalCrypto = {...cryptoModule};
let suffix = 0;
if (stage === "collision") {
    mock.module("node:crypto", () => ({...originalCrypto, randomInt: () => suffix++}));
}
const original = {...fs};
let directoryCreated = false;
mock.module("node:fs", () => ({...original,
    statSync: (...args) => {
        if (stage === "directory-created" && !directoryCreated && String(args[0]).endsWith("/projects/fixture")) {
            directoryCreated = true;
            original.mkdirSync(args[0], {recursive: true});
            throw Object.assign(new Error("Injected concurrent directory creation"), {code: "ENOENT"});
        }
        return original.statSync(...args);
    },
    mkdirSync: (...args) => {
        if (stage === "lock" && String(args[0]).endsWith(".checkpoint-write.lock")) {
            throw new Error("Injected lock failure");
        }
        return original.mkdirSync(...args);
    },
    renameSync: (...args) => {
        if (stage === "before-publish" && String(args[1]).endsWith(".md")) {
            throw new Error("Injected before publication");
        }
        const value = original.renameSync(...args);
        if (stage === "after-publish" && String(args[1]).endsWith(".md")) {
            throw new Error("Injected after publication");
        }
        return value;
    },
    chmodSync: (...args) => {
        if (stage === "permissions" && String(args[0]).endsWith(".md")) {
            throw new Error("Injected file permission failure");
        }
        return original.chmodSync(...args);
    },
    readFileSync: (...args) => {
        if (stage === "read-back" && String(args[0]).endsWith(".md")) {
            throw new Error("Injected read-back failure");
        }
        return original.readFileSync(...args);
    },
}));
`);
    git("init", "-q", "-b", "main");
    git("config", "user.email", "fixture@example.test");
    git("config", "user.name", "Fixture");
    git("config", "commit.gpgsign", "false");
    writeFileSync(join(workdir, "README.md"), "# Fixture\n");
    git("add", "README.md");
    git("commit", "-qm", "fixture");
});
afterEach(() => {
    rmSync(home, {recursive: true, force: true});
});

describe("Context Save entry", () => {
    test("uses the approved preamble and preserves workflow order on both hosts", () => {
        const template = readFileSync(TEMPLATE, "utf8");
        expect(skillPreambleContractErrors(template, "context-save")).toEqual([]);
        expect(template).toContain("preamble-tier: 2");
        expect(template).toContain("  - AskUserQuestion");
        const claude = rewriteClaudeSkillInvocations(renderTemplate(template, "context-save"), ["context-save", "context-restore"]);
        const codex = buildExternalSkill(getHostConfig("codex"), "context-save", TEMPLATE, ROOT, join(home, "generated")).files[0]!.content;
        for (const output of [claude, codex]) {
            const headings = ["Step 1 — Gather current state", "Step 2 — Summarize the handoff", "Step 3 — Try to determine session duration", "Step 4 — Prepare private input", "Step 5 — Publish and report", "## List flow"];
            const positions = headings.map((heading) => output.indexOf(heading));
            expect(positions.every((position) => position > 0)).toBe(true);
            expect(positions).toEqual([...positions].sort((a, b) => a - b));
            expect(output).toContain("## Context Recovery (soft directive)");
            expect(output).toContain("Reject nonzero exits, invalid JSON, missing or");
            expect(output).toContain("contradictory fields and paths for another project");
            expect(output).toContain("Only when a title genuinely cannot be inferred");
            expect(output).toContain("including when no readable rows exist");
            expect(output).not.toContain("source_skill");
        }
        expect(claude).toContain("/parax:context-restore");
        expect(codex).toContain("$parax-context-restore");
        expect(codex).toContain('bun "${PARAX_ROOT:-$HOME/.codex/parax}/bin/parax-context-checkpoint.ts" save');
    });

    test("uses the same project for both generated startup fragments and checkpoint commands", () => {
        const template = readFileSync(TEMPLATE, "utf8");
        const outputs = [
            ["claude", renderTemplate(template, "context-save")],
            ["codex", buildExternalSkill(getHostConfig("codex"), "context-save", TEMPLATE, ROOT, join(home, "generated")).files[0]!.content],
        ] as const;
        for (const [host, output] of outputs) {
            const fragment = output.match(/## Preamble \(run first\)\n\n```bash\n([\s\S]*?)```/)?.[1];
            expect(fragment).toBeDefined();
            const slug = `selected-${host}`;
            const env = {PARAX_ROOT: ROOT, PARAX_PROJECT_SLUG: slug, SLUG: "stale-project", PARAX_SESSION_KIND: "spawned"};
            const startup = command(["bash", "-c", fragment!], env);
            expect(startup.status, startup.stderr).toBe(0);
            expect(fragment).toContain(`parax-preamble-start.ts" --host ${host}`);
            expect(startup.stdout.split("\n").filter((line) => line.startsWith("SLUG:"))).toEqual([`SLUG: ${slug}`]);
            const saved = save(input(), env);
            expect(saved.path).toBe(join(stateRoot, "projects", slug, "checkpoints", "20260812-120000-authentication-refactor.md"));
            for (const args of [["list"], ["list", "--all"]]) {
                const listed = run(args, undefined, env);
                expect(listed.status, listed.stderr).toBe(0);
                expect(JSON.parse(listed.stdout).checkpoints.map((entry: {path: string}) => entry.path)).toEqual([saved.path]);
            }
            const opened = run(["read", saved.path], undefined, env);
            expect(opened.status, opened.stderr).toBe(0);
            expect(JSON.parse(opened.stdout)).toEqual({path: saved.path, checkpoint: saved.checkpoint});
            const afterStartup = command(["bash", "-c", `${fragment}\nbun "$PARAX_ROOT/bin/parax-context-checkpoint.ts" list --all`], env);
            expect(afterStartup.status, afterStartup.stderr).toBe(0);
            expect(JSON.parse(afterStartup.stdout.split("\n").at(-1)!).checkpoints[0].path).toBe(saved.path);
        }
        expect(existsSync(join(stateRoot, "projects", "stale-project"))).toBe(false);
    });

    test("gathers NUL-delimited renamed deleted staged and untracked paths before saving", () => {
        writeFileSync(join(workdir, "old name.ts"), "old\n");
        writeFileSync(join(workdir, "removed.ts"), "removed\n");
        git("add", "old name.ts", "removed.ts");
        git("commit", "-qm", "tracked files");
        git("mv", "old name.ts", "new name.ts");
        rmSync(join(workdir, "removed.ts"));
        writeFileSync(join(workdir, "README.md"), "changed\n");
        writeFileSync(join(workdir, "line\nreturn\r.ts"), "untracked\n");
        const gathered = execute("### Step 1 — Gather current state");
        expect(gathered.status, gathered.stderr).toBe(0);
        const state = JSON.parse(gathered.stdout);
        expect(state).toMatchObject({git_applicable: true, branch: "main", files_modified: ["README.md", "line\nreturn\r.ts", "new name.ts", "removed.ts"]});
        expect(state.status).toContain("README.md");
        expect(state.diff_stat).toContain("removed.ts");
        expect(state.staged_diff_stat).toContain("old name.ts");
        expect(state.recent_commits).toContain("tracked files");
        git("checkout", "-qb", "after-capture");
        const written = save(input({branch: state.branch, files_modified: state.files_modified}));
        expect(written.checkpoint.branch).toBe("main");
        expect(written.checkpoint.files_modified).toEqual(state.files_modified);
        expect(JSON.parse(run(["read", written.path]).stdout).checkpoint).toEqual(written.checkpoint);
    });

    test("distinguishes unborn detached and confirmed non-Git directories", () => {
        const original = workdir;
        workdir = join(home, "new-repo");
        mkdirSync(workdir);
        git("init", "-q", "-b", "new-main");
        let result = execute("### Step 1 — Gather current state");
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({branch: "new-main", recent_commits: "", git_applicable: true});
        expect(JSON.parse(run(["list"]).stdout).branch).toBe("new-main");
        workdir = original;
        git("checkout", "--detach", "-q");
        result = execute("### Step 1 — Gather current state");
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout).branch).toBe("HEAD");
        expect(JSON.parse(run(["list"]).stdout).branch).toBe("HEAD");
        workdir = join(home, "not-a-repo");
        mkdirSync(workdir);
        result = execute("### Step 1 — Gather current state");
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({branch: "unknown", files_modified: [], git_applicable: false});
        expect(save(input({branch: "unknown"})).checkpoint.branch).toBe("unknown");
        expect(JSON.parse(run(["list"]).stdout).branch).toBe("unknown");
    });

    test("reports actual Git errors instead of substituting unknown or a clean state", () => {
        const bin = join(home, "bin");
        mkdirSync(bin);
        writeFileSync(join(bin, "git"), "#!/bin/sh\nprintf 'Injected Git read failure\\n' >&2\nexit 128\n", {mode: 0o700});
        const env = {PATH: `${bin}:${process.env.PATH}`};
        for (const result of [execute("### Step 1 — Gather current state", env), run(["list"], undefined, env)]) {
            expect(result.status).not.toBe(0);
            expect(result.stdout).toBe("");
            expect(result.stderr).toContain("Injected Git read failure");
        }
    });

    test("prepares private input and cleans it after real publication through a spaced installation path", () => {
        const prepared = execute("### Step 4 — Prepare private input");
        expect(prepared.status, prepared.stderr).toBe(0);
        const path = prepared.stdout.replace("CONTEXT_INPUT=", "");
        expect(lstatSync(path).mode & 0o777).toBe(0o600);
        writeFileSync(path, `${JSON.stringify(input())}\n`);
        const runtime = join(home, "runtime with spaces");
        symlinkSync(ROOT, runtime);
        const result = execute("### Step 5 — Publish and report", {PARAX_ROOT: runtime, CONTEXT_INPUT: path});
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({changed: true, checkpoint: input()});
        expect(existsSync(path)).toBe(false);
    });

    test("keeps publication failure separate from temporary cleanup", () => {
        const path = inputFile({invalid: true});
        const result = execute("### Step 5 — Publish and report", {CONTEXT_INPUT: path});
        expect(result.status).not.toBe(0);
        expect(result.stdout).toBe("");
        expect(existsSync(path)).toBe(false);
        const bin = join(home, "bin");
        mkdirSync(bin);
        writeFileSync(join(bin, "rm"), "#!/bin/sh\nexit 9\n", {mode: 0o700});
        const retained = inputFile(input());
        const success = execute("### Step 5 — Publish and report", {CONTEXT_INPUT: retained, PATH: `${bin}:${process.env.PATH}`});
        expect(success.status, success.stderr).toBe(0);
        expect(JSON.parse(success.stdout).changed).toBe(true);
        expect(success.stderr).toContain("Temporary input cleanup failed");
        expect(existsSync(retained)).toBe(true);
    });

    test("computes duration from a supplied start and rejects future start times", () => {
        const bin = join(home, "bin");
        mkdirSync(bin);
        writeFileSync(join(bin, "ps"), "#!/bin/sh\nprintf 'Fixture process start\\n'\n", {mode: 0o700});
        writeFileSync(join(bin, "date"), "#!/bin/sh\ncase \"$1\" in\n-d|-j) printf '100\\n' ;;\n*) printf '%s\\n' \"$FIXTURE_NOW\" ;;\nesac\n", {mode: 0o700});
        const env = {PATH: `${bin}:${process.env.PATH}`, FIXTURE_NOW: "160"};
        expect(execute("### Step 3 — Try to determine session duration", env).stdout).toContain("SESSION_DURATION_S=60");
        expect(execute("### Step 3 — Try to determine session duration", {...env, FIXTURE_NOW: "99"}).stdout).toContain("SESSION_DURATION_S=unknown");
    });

    test("cleans a failed private-input preparation without publishing", () => {
        const bin = join(home, "bin");
        mkdirSync(bin);
        writeFileSync(join(bin, "chmod"), "#!/bin/sh\nexit 9\n", {mode: 0o700});
        const failed = execute("### Step 4 — Prepare private input", {PATH: `${bin}:${process.env.PATH}`});
        expect(failed.status).toBe(9);
        expect(failed.stdout).toBe("");
        expect(readdirSync(home).filter((name) => name.startsWith("parax-context-save."))).toEqual([]);
        expect(existsSync(checkpointDir())).toBe(false);
    });

    test("reports unknown duration when process start is unavailable", () => {
        const bin = join(home, "bin");
        mkdirSync(bin);
        writeFileSync(join(bin, "ps"), "#!/bin/sh\nexit 1\n", {mode: 0o700});
        const result = execute("### Step 3 — Try to determine session duration", {PATH: `${bin}:${process.env.PATH}`});
        expect(result.stdout).toContain("SESSION_DURATION_S=unknown");
    });
});

describe("Context checkpoint writer", () => {
    test("renders private canonical metadata with optional duration and exact user content", () => {
        const result = save(input({session_duration_s: 125, files_modified: ["z.ts", "a.ts", "z.ts"]}));
        expect(result.path).toBe(join(checkpointDir(), "20260812-120000-authentication-refactor.md"));
        expect(result.checkpoint).toEqual({...input(), files_modified: ["a.ts", "z.ts"], session_duration_s: 125, status: "in-progress", timestamp: INSTANT});
        const text = readFileSync(result.path, "utf8");
        expect(text.startsWith('---\nstatus: in-progress\nbranch: "main"\ntimestamp: "2026-08-12T12:00:00.000Z"\nsession_duration_s: 125\nfiles_modified:\n  - "a.ts"\n  - "z.ts"\n---\n')).toBe(true);
        expect(lstatSync(result.path).mode & 0o777).toBe(0o600);
        expect(lstatSync(checkpointDir()).mode & 0o777).toBe(0o700);
        expect(lstatSync(join(checkpointDir(), "..")).mode & 0o777).toBe(0o700);
        expect(JSON.parse(run(["read", result.path]).stdout)).toEqual({path: result.path, checkpoint: result.checkpoint});
    });

    test("uses the actual UTC clock without a production timestamp override", () => {
        const before = Date.now();
        const result = save(input(), {FIXTURE_TIME: undefined});
        expect(Date.parse(result.checkpoint.timestamp)).toBeGreaterThanOrEqual(before);
        expect(Date.parse(result.checkpoint.timestamp)).toBeLessThanOrEqual(Date.now());
        expect(result.path).toMatch(/\/\d{8}-\d{6}-authentication-refactor\.md$/);
    });

    test("sanitizes only the filename fragment and preserves the original title", () => {
        for (const [title, slug] of [
            ["Wintermute Progress", "wintermute-progress"], ["foo   bar\t\tbaz", "foo-bar-baz"],
            ["v1.0.1-release-notes", "v1.0.1-release-notes"], ["a".repeat(200), "a".repeat(60)],
            ["认证流程", "untitled"], ["../../../etc/passwd", "......etcpasswd"],
            ["Résümé cleanup", "rsm-cleanup"], ["$(printf injected) ; note", "printf-injected--note"],
        ] as const) {
            const result = save(input({title}));
            expect(basename(result.path)).toBe(`20260812-120000-${slug}.md`);
            expect(result.checkpoint.title).toBe(title);
        }
        expect(existsSync(join(workdir, "injected"))).toBe(false);
    });

    test("appends identical and different saves in the same second without changing earlier files", () => {
        const first = save();
        const old = readFileSync(first.path);
        const repeated = save();
        const changed = save(input({summary: "A different saved state."}));
        expect(repeated.changed).toBe(true);
        expect(changed.changed).toBe(true);
        expect(new Set([first.path, repeated.path, changed.path]).size).toBe(3);
        expect(repeated.path).toMatch(/authentication-refactor-[a-z0-9]{4}\.md$/);
        expect(readFileSync(first.path)).toEqual(old);
    });

    test("preserves corrupt directory and dangling-link collisions without reading their contents", () => {
        mkdirSync(checkpointDir(), {recursive: true});
        const path = join(checkpointDir(), "20260812-120000-authentication-refactor.md");
        writeFileSync(path, "corrupt\n");
        expect(save().path).not.toBe(path);
        expect(readFileSync(path, "utf8")).toBe("corrupt\n");
        rmSync(path);
        mkdirSync(path);
        expect(save().path).not.toBe(path);
        expect(lstatSync(path).isDirectory()).toBe(true);
        rmSync(path, {recursive: true});
        symlinkSync(join(home, "missing-target"), path);
        expect(save().path).not.toBe(path);
        expect(lstatSync(path).isSymbolicLink()).toBe(true);
    });

    test("allocates another suffix when the generated suffix is already occupied", () => {
        mkdirSync(checkpointDir(), {recursive: true});
        const base = join(checkpointDir(), "20260812-120000-authentication-refactor");
        writeFileSync(`${base}.md`, "base occupied");
        writeFileSync(`${base}-0000.md`, "suffix occupied");
        const result = save(input(), {FIXTURE_FAULT: "collision"});
        expect(result.path).toBe(`${base}-0001.md`);
        expect(readFileSync(`${base}.md`, "utf8")).toBe("base occupied");
        expect(readFileSync(`${base}-0000.md`, "utf8")).toBe("suffix occupied");
    });

    test("cleans recognized transaction temps and preserves unrelated files", () => {
        const first = save();
        const temp = `${first.path}.${process.pid}.${crypto.randomUUID()}.tmp`;
        const unrelated = `${first.path}.backup`;
        writeFileSync(temp, "partial");
        writeFileSync(unrelated, "backup");
        expect(save().path).not.toBe(first.path);
        expect(existsSync(temp)).toBe(false);
        expect(readFileSync(unrelated, "utf8")).toBe("backup");
    });

    test("accepts a directory created between its two existence observations", () => {
        const result = save(input(), {FIXTURE_FAULT: "directory-created"});
        expect(result.changed).toBe(true);
        expect(run(["read", result.path]).status).toBe(0);
    });

    test("serializes concurrent saves into distinct complete records", async () => {
        const children = [input(), input()].map((body) => Bun.spawn([process.execPath, "--preload", preload, CLI, "save", inputFile(body)], {
            cwd: workdir, env: environment(), stdin: "ignore", stdout: "pipe", stderr: "pipe",
        }));
        const results = await Promise.all(children.map(async (child) => ({status: await child.exited, stdout: await new Response(child.stdout).text(), stderr: await new Response(child.stderr).text()})));
        expect(results.map((result) => result.status), results.map((result) => result.stderr).join("\n")).toEqual([0, 0]);
        const paths = results.map((result) => (JSON.parse(result.stdout) as SaveResult).path);
        expect(new Set(paths).size).toBe(2);
        expect(readdirSync(checkpointDir()).filter((name) => name.endsWith(".md"))).toHaveLength(2);
        for (const path of paths) {
            expect(run(["read", path]).status).toBe(0);
        }
    });

    test("rejects invalid input bytes types and sizes without publishing", () => {
        const path = join(home, "bad.json");
        for (const content of ["{}\n", JSON.stringify(input()), `${JSON.stringify(input())}\n\n`, `﻿${JSON.stringify(input())}\n`, "{bad}\n", Buffer.from([0xff, 0x0a]), "x".repeat(262145)]) {
            writeFileSync(path, content);
            const result = run(["save", path]);
            expect(result.status).not.toBe(0);
            expect(result.stdout).toBe("");
        }
        const linked = join(home, "linked-input.json");
        symlinkSync(path, linked);
        expect(run(["save", linked]).status).not.toBe(0);
        expect(run(["save", home]).status).not.toBe(0);
        expect(existsSync(checkpointDir())).toBe(false);
    });

    test("preserves failures before publication and after publication without claiming rollback", () => {
        for (const stage of ["lock", "before-publish", "after-publish", "permissions", "read-back"]) {
            const root = join(home, stage);
            const result = run(["save"], input(), {PARAX_STATE_ROOT: root, FIXTURE_FAULT: stage});
            expect(result.status).not.toBe(0);
            expect(result.stdout).toBe("");
            expect(result.stderr).toContain("Injected");
            const directory = join(root, "projects", SLUG, "checkpoints");
            const files = readdirSync(directory).filter((name) => name.endsWith(".md"));
            expect(files.length).toBe(["lock", "before-publish"].includes(stage) ? 0 : 1);
            if (files.length > 0) {
                expect(run(["read", join(directory, files[0]!)], undefined, {PARAX_STATE_ROOT: root}).status).toBe(0);
            }
        }
    });
});

describe("Context checkpoint list and read", () => {
    test("orders by filename instead of mtime and filters only readable records by branch", () => {
        const first = save(input({title: "Earlier main"}));
        const second = save(input({branch: "other", title: "Later other"}), {FIXTURE_TIME: "2026-08-12T12:01:00.000Z"});
        utimesSync(first.path, new Date("2030-01-01"), new Date("2030-01-01"));
        utimesSync(second.path, new Date("2020-01-01"), new Date("2020-01-01"));
        writeFileSync(join(checkpointDir(), "broken.md"), "not a checkpoint\n");
        const all = JSON.parse(run(["list", "--all"]).stdout);
        expect(all.checkpoints.map((entry: {path: string}) => entry.path)).toEqual([second.path, first.path]);
        expect(all.checkpoints[0]).toEqual({path: second.path, filename: basename(second.path), timestamp: second.checkpoint.timestamp, title: "Later other", branch: "other", status: "in-progress"});
        const current = JSON.parse(run(["list"]).stdout);
        expect(current.checkpoints.map((entry: {path: string}) => entry.path)).toEqual([first.path]);
        expect(current.unreadable).toEqual(all.unreadable);
        expect(current.unreadable[0].filename).toBe("broken.md");
    });

    test("returns empty lists for missing directories empty directories and unmatched branches", () => {
        expect(JSON.parse(run(["list"]).stdout)).toEqual({branch: "main", checkpoints: [], unreadable: []});
        expect(existsSync(checkpointDir())).toBe(false);
        mkdirSync(checkpointDir(), {recursive: true});
        writeFileSync(join(checkpointDir(), "unfinished.tmp"), "partial");
        expect(JSON.parse(run(["list"]).stdout).checkpoints).toEqual([]);
        save(input({branch: "other"}));
        expect(JSON.parse(run(["list"]).stdout).checkpoints).toEqual([]);
        expect(JSON.parse(run(["list", "--all"]).stdout).checkpoints).toHaveLength(1);
    });

    test("reports bad names contents encodings file links and directories individually", () => {
        const good = save();
        const candidates = ["bad-name.md", "20260812-120000-empty.md", "20260812-120000-encoding.md", "20260812-120000-linked.md", "20260812-120000-directory.md"];
        writeFileSync(join(checkpointDir(), candidates[0]!), "bad\n");
        writeFileSync(join(checkpointDir(), candidates[1]!), "");
        writeFileSync(join(checkpointDir(), candidates[2]!), Buffer.from([0xff, 0x0a]));
        symlinkSync(good.path, join(checkpointDir(), candidates[3]!));
        mkdirSync(join(checkpointDir(), candidates[4]!));
        const result = run(["list", "--all"]);
        expect(result.status, result.stderr).toBe(0);
        const list = JSON.parse(result.stdout);
        expect(list.checkpoints.map((entry: {path: string}) => entry.path)).toEqual([good.path]);
        expect(list.unreadable.map((entry: {filename: string}) => entry.filename)).toEqual([...candidates].sort().reverse());
        expect(list.unreadable.every((entry: {reason: string}) => entry.reason.length > 0)).toBe(true);
    });

    test.skipIf(!canRevokeReads())("reports unreadable files separately and unreadable directories as failures", () => {
        const first = save();
        chmodSync(first.path, 0);
        expect(() => readFileSync(first.path)).toThrow();
        let result = run(["list"]);
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout).unreadable[0].reason).toContain("EACCES");
        chmodSync(first.path, 0o600);
        chmodSync(checkpointDir(), 0);
        result = run(["list"]);
        chmodSync(checkpointDir(), 0o700);
        expect(result.status).not.toBe(0);
        expect(result.stdout).toBe("");
        expect(result.stderr).toContain("EACCES");
    });

    test("normalizes absolute roots and accepts project and checkpoint directory links", () => {
        const first = save();
        const project = join(stateRoot, "projects", SLUG);
        const relocated = join(home, "relocated-project");
        renameSync(project, relocated);
        symlinkSync(relocated, project);
        expect(save().changed).toBe(true);
        expect(run(["read", first.path]).status).toBe(0);
        const target = join(home, "relocated-checkpoints");
        renameSync(checkpointDir(), target);
        symlinkSync(target, checkpointDir());
        const next = save(input(), {PARAX_STATE_ROOT: `${home}//state///`});
        expect(next.path.startsWith(`${checkpointDir()}/`)).toBe(true);
        expect(run(["read", next.path], undefined, {PARAX_STATE_ROOT: `${home}//state///`}).status).toBe(0);
        expect(JSON.parse(run(["list", "--all"]).stdout).checkpoints).toHaveLength(3);
    });

    test("rejects non-directories and dangling directory links without treating them as empty", () => {
        mkdirSync(join(stateRoot, "projects"), {recursive: true});
        const project = join(stateRoot, "projects", SLUG);
        writeFileSync(project, "not a directory");
        for (const result of [run(["save"], input()), run(["list"])]) {
            expect(result.status).not.toBe(0);
            expect(result.stdout).toBe("");
        }
        expect(readFileSync(project, "utf8")).toBe("not a directory");
        rmSync(project);
        symlinkSync(join(home, "missing-project"), project);
        expect(run(["list"]).status).not.toBe(0);
        expect(run(["save"], input()).status).not.toBe(0);
    });

    test("uses shared project derivation when no project override is supplied", () => {
        git("remote", "add", "origin", "https://example.test/acme/context-fixture.git");
        const overrides = {PARAX_PROJECT_SLUG: undefined, SLUG: "stale-project", PARAX_SESSION_KIND: "spawned", PARAX_STATE_ROOT: `${stateRoot}///`};
        const saved = save(input(), overrides);
        expect(saved.path).toBe(join(stateRoot, "projects", "acme-context-fixture", "checkpoints", "20260812-120000-authentication-refactor.md"));
        const list = run(["list", "--all"], undefined, overrides);
        expect(list.status, list.stderr).toBe(0);
        expect(JSON.parse(list.stdout).checkpoints[0].path).toBe(saved.path);
        expect(run(["read", saved.path], undefined, overrides).status).toBe(0);
    });

    test("rejects invalid project context before writing or deriving a fallback", () => {
        const first = save();
        for (const overrides of [{PARAX_PROJECT_SLUG: "."}, {PARAX_PROJECT_SLUG: ".."}, {PARAX_STATE_ROOT: "relative", PARAX_PROJECT_SLUG: undefined}]) {
            for (const result of [run(["save"], input(), overrides), run(["list"], undefined, overrides), run(["read", first.path], undefined, overrides)]) {
                expect(result.status).not.toBe(0);
                expect(result.stdout).toBe("");
            }
        }
        expect(existsSync(join(workdir, "relative"))).toBe(false);
        expect(readdirSync(checkpointDir()).filter((name) => name.endsWith(".md"))).toHaveLength(1);
    });

    test("reads only the exact current-project path and reports changed or missing records", () => {
        const saved = save();
        const outside = join(home, basename(saved.path));
        writeFileSync(outside, readFileSync(saved.path));
        for (const path of [outside, saved.path.replace("/checkpoints/", "/checkpoints/../checkpoints/")]) {
            expect(run(["read", path]).status).not.toBe(0);
        }
        expect(run(["read", saved.path], undefined, {PARAX_PROJECT_SLUG: "other"}).status).not.toBe(0);
        writeFileSync(saved.path, readFileSync(saved.path, "utf8").replace("### Summary", "### Notes"));
        let result = run(["read", saved.path]);
        expect(result.status).not.toBe(0);
        expect(result.stdout).toBe("");
        rmSync(saved.path);
        result = run(["read", saved.path]);
        expect(result.status).not.toBe(0);
        expect(result.stdout).toBe("");
    });
});
