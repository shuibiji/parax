/**
 * @fileoverview 验证上下文保存的真实命令、Git 采集、私有存档和直接读取
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, delimiter, dirname, join, sep} from "node:path";
import type {ContextCheckpoint} from "../lib/services/context-checkpoint";
import {withParaxDb, withParaxDbReadOnly} from "../lib/db";

import {getHostConfig} from "../hosts";
import {buildExternalSkill, renderTemplate} from "../scripts/gen-skill-docs.ts";
import {rewriteClaudeSkillInvocations} from "../scripts/host-docs.ts";

import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
type ContextCheckpointInput = Omit<ContextCheckpoint, "status" | "timestamp">;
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
 * 返回检查点引用所在的项目目录
 */
function checkpointDir(): string {
    return join(stateRoot, "projects", SLUG);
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
        GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined,
        GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null",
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
 * 保存并返回命令回执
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
 * @fileoverview 为子进程固定保存时间和重名后缀
 */
import {mock} from "bun:test";
const NativeDate = Date;
/**
 * 固定无参数构造的保存时间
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
const stage = process.env.FIXTURE_FAULT;
const cryptoModule = await import("node:crypto");
const originalCrypto = {...cryptoModule};
let suffix = 0;
if (stage === "collision") {
    mock.module("node:crypto", () => ({...originalCrypto, randomInt: () => suffix++}));
}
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
        expect(template).toContain("preamble-tier: 2");
        expect(template).toContain("  - AskUserQuestion");
        const claude = rewriteClaudeSkillInvocations(renderTemplate(template, "context-save"), ["context-save", "context-restore"]);
        const codex = buildExternalSkill(getHostConfig("codex"), "context-save", TEMPLATE, ROOT, join(home, "generated")).files[0]!.content;
        for (const output of [claude, codex]) {
            const contextSave = output.replace(/\s+/g, " ");
            expect(contextSave).toContain(
                "Keep these keys in English. Values follow the user's language",
            );
            expect(contextSave).toContain(
                "TypeScript derives the filename slug; do not sanitize the title or construct a checkpoint filename",
            );
            const headings = ["Step 1 — Gather current state", "Step 2 — Summarize the handoff", "Step 3 — Try to determine session duration", "Step 4 — Prepare private input", "Step 5 — Publish and report", "## List flow"];
            const positions = headings.map((heading) => output.indexOf(heading));
            expect(positions.every((position) => position > 0)).toBe(true);
            expect(positions).toEqual([...positions].sort((a, b) => a - b));
            expect(output).toContain("## Context Recovery (soft directive)");
            expect(output).not.toContain("source_skill");
        }
        expect(claude).toContain("/parax:context-restore");
        expect(codex).toContain("$parax-context-restore");
        expect(codex).toContain('bun "${PARAX_ROOT:-$HOME/.parax/runtimes/codex}/bin/parax-context-checkpoint.ts" save');
    });

    test.each(["claude", "codex"] as const)("%s startup and checkpoint commands use the same project", (host) => {
        const output = host === "claude"
            ? renderTemplate(readFileSync(TEMPLATE, "utf8"), "context-save")
            : buildExternalSkill(getHostConfig("codex"), "context-save", TEMPLATE, ROOT, join(home, "generated")).files[0]!.content;
        const fragment = output.match(/## Preamble \(run first\)\n\n```bash\n([\s\S]*?)```/)?.[1];
        expect(fragment).toBeDefined();
        const slug = `selected-${host}`;
        const env = {PARAX_ROOT: ROOT, PARAX_PROJECT_SLUG: slug, SLUG: "stale-project", PARAX_SESSION_KIND: "spawned"};
        const startup = command(["bash", "-c", fragment!], env);
        expect(startup.status, startup.stderr).toBe(0);
        expect(fragment).toContain(`parax-preamble-start.ts" --host ${host}`);
        expect(startup.stdout.split("\n").filter((line) => line.startsWith("SLUG:"))).toEqual([`SLUG: ${slug}`]);
        const saved = save(input(), env);
        expect(saved.path).toBe(join(stateRoot, "projects", slug, "20260812-120000-authentication-refactor.md"));
        const listed = run(["list"], undefined, env);
        expect(listed.status, listed.stderr).toBe(0);
        expect(JSON.parse(listed.stdout).checkpoints.map((entry: {path: string}) => entry.path)).toEqual([saved.path]);
        const all = run(["list", "--all"], undefined, env);
        expect(all.status, all.stderr).toBe(0);
        expect(JSON.parse(all.stdout).checkpoints.map((entry: {path: string}) => entry.path)).toEqual([saved.path]);
        const opened = run(["read", saved.path], undefined, env);
        expect(opened.status, opened.stderr).toBe(0);
        expect(JSON.parse(opened.stdout)).toEqual({path: saved.path, checkpoint: saved.checkpoint});
        const afterStartup = command(["bash", "-c", `${fragment}\nbun "$PARAX_ROOT/bin/parax-context-checkpoint.ts" list --all`], env);
        expect(afterStartup.status, afterStartup.stderr).toBe(0);
        expect(JSON.parse(afterStartup.stdout.split("\n").at(-1)!).checkpoints[0].path).toBe(saved.path);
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
        const untracked = process.platform === "win32" ? "line return.ts" : "line\nreturn\r.ts";
        writeFileSync(join(workdir, untracked), "untracked\n");
        const subdir = join(workdir, "nested");
        mkdirSync(subdir);
        writeFileSync(join(subdir, "todo"), "note");
        workdir = subdir;
        expect(script("### Step 1 — Gather current state")).toContain('"git", "--no-optional-locks"');
        const gathered = execute("### Step 1 — Gather current state");
        expect(gathered.status, gathered.stderr).toBe(0);
        const state = JSON.parse(gathered.stdout);
        expect(state).toMatchObject({git_applicable: true, branch: "main", files_modified: ["README.md", untracked, "nested/todo", "new name.ts", "removed.ts"]});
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
        result = execute("### Step 1 — Gather current state", {GIT_TRACE: "1"});
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({branch: "unknown", files_modified: [], git_applicable: false});
        expect(save(input({branch: "unknown"})).checkpoint.branch).toBe("unknown");
        expect(JSON.parse(run(["list"], undefined, {GIT_TRACE: "1"}).stdout).branch).toBe("unknown");
    });

    test("reports actual Git errors instead of substituting unknown or a clean state", () => {
        const env = {GIT_DIR: join(home, "missing-git-dir")};
        for (const result of [execute("### Step 1 — Gather current state", env), run(["list"], undefined, env)]) {
            expect(result.status).not.toBe(0);
            expect(result.stdout).toBe("");
            expect(result.stderr).toContain(env.GIT_DIR);
        }
    });

    test("prepares private input and cleans it after real publication through a spaced installation path", () => {
        const prepared = execute("### Step 4 — Prepare private input");
        expect(prepared.status, prepared.stderr).toBe(0);
        const path = prepared.stdout.replace("CONTEXT_INPUT=", "");
        if (process.platform !== "win32") {
            expect(lstatSync(path).mode & 0o777).toBe(0o600);
        }
        writeFileSync(path, `${JSON.stringify(input())}\n`);
        const runtime = join(home, "runtime with spaces");
        symlinkSync(ROOT, runtime, process.platform === "win32" ? "junction" : "dir");
        const result = execute("### Step 5 — Publish and report", {PARAX_ROOT: runtime, CONTEXT_INPUT: path});
        expect(result.status, result.stderr).toBe(0);
        const saved: SaveResult = JSON.parse(result.stdout);
        expect(saved).toMatchObject({changed: true, checkpoint: input()});
        expect(dirname(saved.path)).toBe(checkpointDir());
        expect(basename(saved.path)).toMatch(/^\d{8}-\d{6}-authentication-refactor\.md$/);
        const read = run(["read", saved.path]);
        expect(read.status, read.stderr).toBe(0);
        expect(JSON.parse(read.stdout)).toEqual({path: saved.path, checkpoint: saved.checkpoint});
        expect(existsSync(path)).toBe(false);
    });

    test("keeps publication failure separate from temporary cleanup", () => {
        const path = inputFile({invalid: true});
        const result = execute("### Step 5 — Publish and report", {CONTEXT_INPUT: path});
        expect(result.status).toBe(2);
        expect(result.stdout).toBe("");
        expect(existsSync(path)).toBe(false);
        const bin = join(home, "bin");
        mkdirSync(bin);
        writeFileSync(join(bin, "rm"), "#!/bin/sh\nexit 9\n", {mode: 0o700});
        const retained = inputFile(input());
        const success = execute("### Step 5 — Publish and report", {CONTEXT_INPUT: retained, PATH: `${bin}${delimiter}${process.env.PATH}`});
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
        const env = {PATH: `${bin}${delimiter}${process.env.PATH}`};
        for (const [now, duration] of [["160", "60"], ["99", "unknown"]]) {
            const result = execute("### Step 3 — Try to determine session duration", {...env, FIXTURE_NOW: now});
            expect(result.status, result.stderr).toBe(0);
            expect(result.stdout.split("\n").at(-1)).toBe(`SESSION_DURATION_S=${duration}`);
        }
    });

    test("reports unknown duration when process start is unavailable", () => {
        const bin = join(home, "bin");
        mkdirSync(bin);
        writeFileSync(join(bin, "ps"), "#!/bin/sh\nexit 1\n", {mode: 0o700});
        const result = execute("### Step 3 — Try to determine session duration", {PATH: `${bin}${delimiter}${process.env.PATH}`});
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout.split("\n").at(-1)).toBe("SESSION_DURATION_S=unknown");
    });
});

describe("Context checkpoint writer", () => {
    test("renders private canonical metadata with optional duration and exact user content", () => {
        const result = save(input({session_duration_s: 125, files_modified: ["z.ts", "a.ts", "z.ts"]}));
        expect(result.path).toBe(join(checkpointDir(), "20260812-120000-authentication-refactor.md"));
        expect(result.checkpoint).toEqual({...input(), files_modified: ["a.ts", "z.ts"], session_duration_s: 125, status: "in-progress", timestamp: INSTANT});
        const text = withParaxDbReadOnly(stateRoot, (db) =>
            db.query<{content: string}, []>("SELECT content FROM parax_context_checkpoints").get()!.content)!;
        expect(text.startsWith('---\nstatus: in-progress\nbranch: "main"\ntimestamp: "2026-08-12T12:00:00.000Z"\nsession_duration_s: 125\nfiles_modified:\n  - "a.ts"\n  - "z.ts"\n---\n')).toBe(true);
        if (process.platform !== "win32") {
            expect(lstatSync(join(stateRoot, "parax.db")).mode & 0o777).toBe(0o600);
            expect(lstatSync(stateRoot).mode & 0o777).toBe(0o700);
        }
        expect(JSON.parse(run(["read", result.path]).stdout)).toEqual({path: result.path, checkpoint: result.checkpoint});
    });

    test("uses the actual UTC clock without a production timestamp override", () => {
        const before = Date.now();
        const result = save(input(), {FIXTURE_TIME: undefined});
        expect(Date.parse(result.checkpoint.timestamp)).toBeGreaterThanOrEqual(before);
        expect(Date.parse(result.checkpoint.timestamp)).toBeLessThanOrEqual(Date.now());
        expect(basename(result.path)).toMatch(/^\d{8}-\d{6}-authentication-refactor\.md$/);
    });

    test.each([
        ["Wintermute Progress", "wintermute-progress"], ["foo   bar\t\tbaz", "foo-bar-baz"],
        ["v1.0.1-release-notes", "v1.0.1-release-notes"], ["a".repeat(200), "a".repeat(60)],
        ["认证流程", "untitled"], ["../../../etc/passwd", "......etcpasswd"],
        ["Résümé cleanup", "rsm-cleanup"], ["$(printf injected) ; note", "printf-injected--note"],
    ] as const)("preserves the title %s and uses the filename fragment %s", (title, slug) => {
        const result = save(input({title}));
        expect(basename(result.path)).toBe(`20260812-120000-${slug}.md`);
        expect(result.checkpoint.title).toBe(title);
    });

    test("appends identical and different saves in the same second without changing earlier rows", () => {
        const first = save();
        const old = run(["read", first.path]);
        expect(old.status, old.stderr).toBe(0);
        const repeated = save();
        const changed = save(input({summary: "A different saved state."}));
        expect(repeated.changed).toBe(true);
        expect(changed.changed).toBe(true);
        expect(new Set([first.path, repeated.path, changed.path]).size).toBe(3);
        expect(repeated.path).toMatch(/authentication-refactor-[a-z0-9]{4}\.md$/);
        const current = run(["read", first.path]);
        expect(current.status, current.stderr).toBe(0);
        expect(current.stdout).toEqual(old.stdout);
    });

    test("allocates another suffix when the generated suffix is already occupied", () => {
        save();
        const base = join(checkpointDir(), "20260812-120000-authentication-refactor");
        expect(save(input(), {FIXTURE_FAULT: "collision"}).path).toBe(`${base}-0000.md`);
        const result = save(input(), {FIXTURE_FAULT: "collision"});
        expect(result.path).toBe(`${base}-0001.md`);
        expect(JSON.parse(run(["list"]).stdout).checkpoints.map((item: {path: string}) => item.path))
            .toEqual([`${base}.md`, `${base}-0001.md`, `${base}-0000.md`]);
    });

    test("serializes concurrent saves into distinct complete records", async () => {
        const inputs = [input({summary: "First save"}), input({summary: "Second save"})];
        const children = inputs.map(body => Bun.spawn([process.execPath, "--preload", preload, CLI, "save", inputFile(body)], {
            cwd: workdir, env: environment(), stdin: "ignore", stdout: "pipe", stderr: "pipe",
        }));
        const results = await Promise.all(children.map(async (child) => ({status: await child.exited, stdout: await new Response(child.stdout).text(), stderr: await new Response(child.stderr).text()})));
        expect(results.map((result) => result.status), results.map((result) => result.stderr).join("\n")).toEqual([0, 0]);
        const receipts = results.map(result => JSON.parse(result.stdout) as SaveResult);
        expect(new Set(receipts.map(saved => saved.path)).size).toBe(2);
        expect(JSON.parse(run(["list"]).stdout).checkpoints).toHaveLength(2);
        for (const [index, saved] of receipts.entries()) {
            expect(saved.checkpoint).toEqual({...inputs[index]!, status: "in-progress", timestamp: INSTANT});
            const read = run(["read", saved.path]);
            expect(read.status, read.stderr).toBe(0);
            expect(JSON.parse(read.stdout)).toEqual({path: saved.path, checkpoint: saved.checkpoint});
        }
    });

    test("rejects invalid input bytes types and sizes without publishing", () => {
        const path = join(home, "bad.json");
        const json = JSON.stringify(input());
        const invalid = Buffer.from(json);
        invalid[invalid.indexOf("Authentication")] = 0xff;
        for (const [content, error] of [
            ["{}\n", "Context checkpoint input is missing required field: title"],
            [`\uFEFF${json}\n`, "JSON Parse error:"],
            ["{bad}\n", "JSON Parse error:"],
            [invalid, `Context checkpoint input is not valid UTF-8: ${path}`],
            [json.padEnd(262145), "Context checkpoint input exceeds the 256 KiB limit"],
        ] as const) {
            writeFileSync(path, content);
            const result = run(["save", path]);
            expect(result.status).toBe(2);
            expect(result.stdout).toBe("");
            expect(result.stderr).toStartWith(error);
        }
        expect(run(["save", home])).toEqual({status: 2, stdout: "", stderr: `Context checkpoint input is not a regular file: ${home}`});
        expect(existsSync(stateRoot)).toBe(false);
    });

    test.each(["", "\n\n", "\r\n"])("accepts JSON suffix %# through a link to a regular input", (suffix) => {
        const path = join(home, "input");
        const linked = join(home, "linked-input");
        symlinkSync(path, linked);
        writeFileSync(path, JSON.stringify(input()) + suffix);
        const result = run(["save", linked]);
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout).checkpoint).toMatchObject(input());
    });

    test("rolls back a save when indexing fails", () => {
        const first = save();
        withParaxDb(stateRoot, (db) => db.run("DROP TABLE parax_search_fts"));
        const result = run(["save"], input());
        expect(result.status).toBe(2);
        expect(result.stdout).toBe("");
        expect(result.stderr).toContain("parax_search_fts");
        expect(JSON.parse(run(["list"]).stdout).checkpoints).toMatchObject([{path: first.path}]);
    });
});

describe("Context checkpoint list and read", () => {
    test("scopes identical keys to project and owner independently of the audit author", () => {
        const first = save();
        const other = save(input({summary: "Other project."}), {PARAX_PROJECT_SLUG: "other"});
        expect(basename(other.path)).toBe(basename(first.path));
        expect(JSON.parse(run(["read", other.path], undefined, {PARAX_PROJECT_SLUG: "other"}).stdout).checkpoint).toEqual(other.checkpoint);
        expect(JSON.parse(run(["list", "--all"]).stdout).checkpoints).toHaveLength(1);
        withParaxDb(stateRoot, (db) => {
            db.run(`INSERT INTO parax_users SELECT 'other', created_by, created_at, updated_by, updated_at, 'other' FROM parax_users`);
            db.run("UPDATE parax_context_checkpoints SET user_id = 'other'");
        });
        expect(JSON.parse(run(["list", "--all"]).stdout).checkpoints).toEqual([]);
        expect(run(["read", first.path]).stderr).toContain("not found");
        const mine = save(input({summary: "New owner's record."}));
        expect(mine.path).toBe(first.path);
        expect(JSON.parse(run(["read", mine.path]).stdout).checkpoint).toEqual(mine.checkpoint);
        expect(withParaxDbReadOnly(stateRoot, (db) => db.query(`SELECT COUNT(*) AS n FROM parax_search_fts f
            JOIN parax_context_checkpoints c ON c.id = f.source_id AND c.project_id = f.project_id
            WHERE f.source_table = 'parax_context_checkpoints'`).get())).toEqual({n: 3});
    });

    test("orders by checkpoint key and filters only readable records by branch", () => {
        const first = save(input({title: "Earlier main"}));
        const second = save(input({branch: "other", title: "Later other"}), {FIXTURE_TIME: "2026-08-12T12:01:00.000Z"});
        const broken = save(input({title: "Broken"}));
        withParaxDb(stateRoot, (db) => db.run("UPDATE parax_context_checkpoints SET content = '' WHERE title = 'Broken'"));
        const all = JSON.parse(run(["list", "--all"]).stdout);
        expect(all.checkpoints.map((entry: {path: string}) => entry.path)).toEqual([second.path, first.path]);
        expect(all.checkpoints[0]).toEqual({path: second.path, filename: basename(second.path), timestamp: second.checkpoint.timestamp, title: "Later other", branch: "other", status: "in-progress"});
        const current = JSON.parse(run(["list"]).stdout);
        expect(current.checkpoints.map((entry: {path: string}) => entry.path)).toEqual([first.path]);
        expect(current.unreadable).toEqual(all.unreadable);
        expect(current.unreadable[0].filename).toBe(basename(broken.path));
    });

    test("returns empty lists for a missing database and unmatched branches", () => {
        expect(JSON.parse(run(["list"]).stdout)).toEqual({branch: "main", checkpoints: [], unreadable: []});
        expect(existsSync(stateRoot)).toBe(false);
        save(input({branch: "other"}));
        expect(JSON.parse(run(["list"]).stdout).checkpoints).toEqual([]);
        expect(JSON.parse(run(["list", "--all"]).stdout).checkpoints).toHaveLength(1);
    });

    test("reports an unreadable database as a failure", () => {
        const db = join(stateRoot, "parax.db");
        if (process.platform === "win32") {
            // Windows 下用同名目录让 SQLite 拒绝打开数据库
            mkdirSync(db, {recursive: true});
        } else {
            save();
            chmodSync(db, 0);
        }
        const result = run(["list"]);
        if (process.platform !== "win32") {
            chmodSync(db, 0o600);
        }
        expect(result.status).toBe(2);
        expect(result.stdout).toBe("");
        expect(result.stderr).toContain("unable to open database file");
    });

    test("normalizes absolute roots and accepts project directory links", () => {
        const first = save();
        const project = join(stateRoot, "projects", SLUG);
        const relocated = join(home, "relocated-project");
        expect(existsSync(project)).toBe(false);
        mkdirSync(project, {recursive: true});
        renameSync(project, relocated);
        if (process.platform !== "win32") {
            chmodSync(relocated, 0o750);
        }
        const mode = lstatSync(relocated).mode;
        symlinkSync(relocated, project, "dir");
        expect(save().changed).toBe(true);
        expect(run(["read", first.path]).status).toBe(0);
        const next = save(input(), {PARAX_STATE_ROOT: `${home}//state///`});
        expect(lstatSync(relocated).mode & 0o777).toBe(process.platform === "win32" ? mode & 0o777 : 0o750);
        expect(dirname(next.path)).toBe(checkpointDir());
        expect(run(["read", next.path], undefined, {PARAX_STATE_ROOT: `${home}//state///`}).status).toBe(0);
        expect(JSON.parse(run(["list", "--all"]).stdout).checkpoints).toHaveLength(3);
    });

    test("first checkpoint write blocks list and read from a different Git remote with the same slug", () => {
        const env = {PARAX_PROJECT_SLUG: undefined};
        git("remote", "add", "origin", "https://host-a.example/org/app.git");
        const saved = save(input(), env);
        workdir = join(home, "peer");
        mkdirSync(workdir);
        git("init", "-q", "-b", "main");
        git("remote", "add", "origin", "https://host-b.example/org/app.git");
        const list = run(["list"], undefined, env);
        const read = run(["read", saved.path], undefined, env);
        const denied = {status: 2, stdout: "", stderr: expect.stringContaining("belongs to a different Git remote")};
        expect([list, read]).toEqual([denied, denied]);
        const explicit = run(["read", saved.path], undefined, {PARAX_PROJECT_SLUG: "org-app"});
        expect(JSON.parse(explicit.stdout).checkpoint).toEqual(saved.checkpoint);
    });

    test("uses shared project derivation when no project override is supplied", () => {
        git("remote", "add", "origin", "https://example.test/acme/context-fixture.git");
        const overrides = {PARAX_PROJECT_SLUG: undefined, SLUG: "stale-project", PARAX_SESSION_KIND: "spawned", PARAX_STATE_ROOT: `${stateRoot}///`};
        const saved = save(input(), overrides);
        expect(saved.path).toBe(join(stateRoot, "projects", "acme-context-fixture", "20260812-120000-authentication-refactor.md"));
        const list = run(["list", "--all"], undefined, overrides);
        expect(list.status, list.stderr).toBe(0);
        expect(JSON.parse(list.stdout).checkpoints[0].path).toBe(saved.path);
        expect(run(["read", saved.path], undefined, overrides).status).toBe(0);
    });

    test("rejects invalid project context before writing or deriving a fallback", () => {
        const first = save();
        for (const overrides of [{PARAX_PROJECT_SLUG: "."}, {PARAX_PROJECT_SLUG: ".."}, {PARAX_STATE_ROOT: "", PARAX_PROJECT_SLUG: undefined}, {PARAX_STATE_ROOT: "relative", PARAX_PROJECT_SLUG: undefined}]) {
            for (const result of [run(["save"], input(), overrides), run(["list"], undefined, overrides), run(["read", first.path], undefined, overrides)]) {
                expect(result.status).not.toBe(0);
                expect(result.stdout).toBe("");
            }
        }
        expect(existsSync(join(workdir, "relative"))).toBe(false);
        expect(JSON.parse(run(["list"]).stdout).checkpoints).toHaveLength(1);
    });

    test("reads only the exact current-project path and reports changed or missing records", () => {
        const saved = save();
        const outside = join(home, basename(saved.path));
        for (const path of [outside, `${checkpointDir()}${sep}..${sep}${SLUG}${sep}${basename(saved.path)}`]) {
            expect(run(["read", path])).toEqual({status: 2, stdout: "",
                stderr: `Context checkpoint path is outside the current project directory: ${path}`});
        }
        expect(run(["read", saved.path], undefined, {PARAX_PROJECT_SLUG: "other"})).toEqual({status: 2, stdout: "",
            stderr: `Context checkpoint path is outside the current project directory: ${saved.path}`});
        withParaxDb(stateRoot, (db) => db.run("UPDATE parax_context_checkpoints SET content = 'invalid'"));
        expect(run(["read", saved.path])).toEqual({status: 2, stdout: "",
            stderr: "Context checkpoint must use LF without NUL and exactly one final newline"});
        withParaxDb(stateRoot, (db) => db.run("DELETE FROM parax_context_checkpoints"));
        expect(run(["read", saved.path])).toEqual({status: 2, stdout: "", stderr: `Context checkpoint not found: ${saved.path}`});
    });
});
