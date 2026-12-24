/**
 * @fileoverview 验证恢复入口的候选筛选、严格读取、完整展示和两宿主接线
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {spawnSync} from "node:child_process";
import {writePlanning} from "../lib/artifacts/plan-artifact";
import {withParaxDb} from "../lib/db";
import {getHostConfig} from "../hosts";
import {buildExternalSkill, renderTemplate, skillPreambleContractErrors} from "../scripts/gen-skill-docs.ts";
import {rewriteClaudeSkillInvocations} from "../scripts/host-docs.ts";
import {readContextCheckpoint, renderContextCheckpoint, type ContextCheckpoint} from "../lib/artifacts/context-checkpoint";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE = join(ROOT, "skills/context-restore/SKILL.md.tmpl");
const source = readFileSync(TEMPLATE, "utf8");
const outputs = [
    rewriteClaudeSkillInvocations(renderTemplate(source, "context-restore"), ["context-save", "context-restore"]),
    buildExternalSkill(getHostConfig("codex"), "context-restore", TEMPLATE, ROOT).files[0]!.content,
];
let home: string;
let repo: string;
let directory: string;
let env: NodeJS.ProcessEnv;

/**
 * 从生成正文提取指定步骤的生产命令
 * @param output 生成正文
 * @param heading 步骤标题
 */
function block(output: string, heading: string): string {
    const section = output.split(`${heading}\n`)[1];
    expect(section, `Missing step: ${heading}`).toBeDefined();
    const command = section!.match(/```bash\n([\s\S]*?)```/)?.[1];
    expect(command, `Missing command: ${heading}`).toBeDefined();
    return command!;
}

/**
 * 在隔离项目中运行命令
 * @param command 命令和参数
 * @param overrides 本次调用的环境变量
 */
function run(command: string[], overrides: NodeJS.ProcessEnv = {}) {
    const result = spawnSync(command[0]!, command.slice(1), {
        cwd: repo, env: {...env, ...overrides}, encoding: "utf8", timeout: 10_000,
    });
    return {status: result.status, stdout: result.stdout, stderr: result.stderr};
}

/**
 * 执行当前宿主的恢复命令并检查保留的四个信息来源
 * @param output 宿主生成的入口正文
 */
function assertRecoveryWithoutCheckpoint(output: string): void {
    const command = block(output, "## Context Recovery (soft directive)");
    expect(command).toMatch(/parax-context-recovery\.ts"[^\n]* --skip-checkpoint/);
    const result = run(["bash", "-c", command]);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toBe("");
    for (const label of ["Direction files:", "Review file lines:", "Active decisions:", "Learnings:"]) {
        expect(result.stdout).toContain(label);
    }
    expect(result.stdout).not.toContain("Checkpoint:");
}

/**
 * 生成带指定时间和分支的正式检查点
 * @param index 距固定起点的秒数
 * @param branch 保存分支
 * @param overrides 检查点字段
 */
function sample(index: number, branch = "main", overrides: Partial<ContextCheckpoint> = {}) {
    const checkpoint: ContextCheckpoint = {
        title: "Work", branch, status: "in-progress",
        timestamp: new Date(Date.UTC(2026, 7, 12, 12, 0, index)).toISOString(),
        files_modified: [], summary: "Saved work.", decisions_made: "- Keep the interface.",
        remaining_work: "1. Inspect the failing command.\n2. Run the focused test.", notes: "- None.",
        ...overrides,
    };
    const name = checkpoint.timestamp.replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
    return {key: `${name}-work.md`, ...checkpoint, content: renderContextCheckpoint(checkpoint)};
}

/**
 * 一次写入全部候选存档
 * @param items 存档样本
 */
function insert(items: ReturnType<typeof sample>[]) {
    writePlanning(env.PARAX_STATE_ROOT!, "restore-project", (db, project, user) => {
        db.run(`INSERT OR REPLACE INTO parax_context_checkpoints (id, created_by, created_at, updated_by, updated_at,
            user_id, project_id, checkpoint_key, branch, title, status, content)
            SELECT value->>'$.key', ?1, value->>'$.timestamp', ?1, value->>'$.timestamp', ?1, ?2,
            value->>'$.key', value->>'$.branch', value->>'$.title', value->>'$.status', value->>'$.content'
            FROM json_each(?3)`, [user, project, JSON.stringify(items)]);
    });
    return items.map((item) => join(directory, item.key));
}

/**
 * 保存一个指定分支和时间的样本
 * @param index 秒数
 * @param branch 分支名
 * @param overrides 覆盖字段
 */
function seed(index: number, branch = "main", overrides: Partial<ContextCheckpoint> = {}): string {
    return insert([sample(index, branch, overrides)])[0]!;
}

/**
 * 更新正文或移除选中的存档
 * @param path 存档引用
 * @param content 新正文
 */
function change(path: string, content?: string) {
    withParaxDb(env.PARAX_STATE_ROOT!, (db) => {
        const id = path.slice(directory.length + 1);
        if (content === undefined) {
            db.run("DELETE FROM parax_context_checkpoints WHERE id = ?", [id]);
        } else {
            db.run("UPDATE parax_context_checkpoints SET content = ? WHERE id = ?", [content, id]);
        }
    });
}

/**
 * 执行候选发现片段并返回成功结果
 * @param output 生成正文
 * @param overrides 本次调用的环境变量
 */
function discover(output: string, overrides: NodeJS.ProcessEnv = {}) {
    const result = run(["bash", "-c", block(output, "Step 1 — Discover validated candidates")], overrides);
    expect(result.status, result.stderr).toBe(0);
    return JSON.parse(result.stdout) as {
        branch: string;
        checkpoints: Array<{path: string; branch: string; title: string; filename: string}>;
        unreadable: Array<{filename: string; reason: string}>;
    };
}

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-restore-flow-"));
    repo = join(home, "repo");
    mkdirSync(repo);
    const runtime = join(home, "runtime with spaces");
    symlinkSync(ROOT, runtime, process.platform === "win32" ? "junction" : "dir");
    directory = join(home, "state", "projects", "restore-project");
    env = {
        ...process.env, HOME: home, TMPDIR: home, PARAX_ROOT: runtime,
        PARAX_STATE_ROOT: join(home, "state"), PARAX_PROJECT_SLUG: "restore-project", SLUG: undefined,
        GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined,
        GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null",
    };
    expect(run(["git", "-C", repo, "init", "-q", "-b", "main"]).status).toBe(0);
});

afterEach(() => rmSync(home, {recursive: true, force: true}));

describe("context restore production flow", () => {
    test("wires the tier-two preamble and existing interfaces on both hosts", () => {
        expect(source).toContain("preamble-tier: 2");
        expect(skillPreambleContractErrors(source, "context-restore")).toEqual([]);
        expect(source.match(/\{\{\w+\}\}/g)).toEqual(["{{PREAMBLE}}"]);
        expect(source).toMatch(/allowed-tools:\n  - Bash\n  - Read\n  - AskUserQuestion/);
        for (const output of outputs) {
            expect(output).toContain("## Context Recovery (soft directive)");
            expect(output.indexOf("## Context Recovery (soft directive)")).toBeLessThan(output.indexOf("## Step 0 — Detect mode"));
            expect(output).toContain("## AskUserQuestion Format");
            expect(block(output, "Step 1 — Discover validated candidates")).toContain("list --all");
            expect(block(output, "Step 3 — Read the exact candidate")).toContain('read "$CHECKPOINT_PATH"');
            expect(block(output, "Full file")).toContain("renderContextCheckpoint");
            expect(output).not.toMatch(/\{\{\w+\}\}/);
        }
        expect(outputs[0]).toContain("/parax:context-save list --all");
        expect(outputs[1]).toContain("$parax-context-save list --all");
        expect(outputs[1]).toContain('${PARAX_ROOT:-$HOME/.codex/parax}/lib/artifacts/context-checkpoint.ts');
    });

    test("states selection, presentation and stopping rules without retired metadata", () => {
        const text = source.replace(/\s+/g, " ");
        for (const sentence of [
            "Default: select the first candidate.",
            "Do not reinterpret a rejected number as a title fragment.",
            "match the original `title` and `filename` by case-insensitive literal substring",
            "show title, saved time, branch and candidate number, then ask the user to choose",
            "If the candidate-to-path mapping is lost, rediscover and show the candidates again",
            "If selection is cancelled or cannot be obtained, stop without choosing for the user.",
            "The returned `path` must equal `CHECKPOINT_PATH`",
            "Omit the Duration line when `session_duration_s` is absent",
            "After presenting the context, ask using the shared AskUserQuestion Format",
            "summarize the first concrete item in `remaining_work` and suggest starting there, then end",
            "If the record explicitly has no remaining work, say so without inventing a task",
            "Context only: keep the displayed context and end.",
        ]) {
            expect(text).toContain(sentence);
        }
        expect(source).toContain("decisions_made");
        expect(source).toContain("files_modified");
        expect(source).not.toMatch(/source_skill|CURRENT_HEAD|CURRENT_DIRTY|Saved dirty|Code changed/);
    });

    test.each(outputs)("host %#: returns a valid empty list for a missing database", (output) => {
        assertRecoveryWithoutCheckpoint(output);
        expect(discover(output)).toEqual({branch: "main", checkpoints: [], unreadable: []});
    });

    test.each(outputs)("host %#: takes the newest 200 before branch preference and caps the result at 20", (output) => {
        const paths = insert(Array.from({length: 201}, (_, index) => sample(index, index < 2 ? "main" : "other")));
        const result = discover(output);
        expect(result.checkpoints.map((entry) => entry.path)).toEqual([paths[1]!, ...paths.slice(182).reverse()]);
        expect(result.checkpoints).toHaveLength(20);
        expect(result.checkpoints.some((entry) => entry.path === paths[0])).toBe(false);
        expect(result.unreadable).toEqual([]);
        assertRecoveryWithoutCheckpoint(output);
    });

    test.each(outputs)("host %#: keeps stable same-branch order and falls back without dropping other branches", (output) => {
        const [mine, newerMine, other] = insert([sample(0), sample(1), sample(2, "other")]);
        expect(discover(output).checkpoints.map((entry) => entry.path)).toEqual([newerMine!, mine!, other!]);
        expect(run(["git", "-C", repo, "symbolic-ref", "HEAD", "refs/heads/empty-branch"]).status).toBe(0);
        const result = discover(output);
        expect(result.branch).toBe("empty-branch");
        expect(result.checkpoints.map((entry) => entry.path)).toEqual([other!, newerMine!, mine!]);
    });

    test.each(outputs)("host %#: preserves detached and non-Git branch identifiers", (output) => {
        const [detached, unknown] = insert([sample(0, "HEAD"), sample(1, "unknown"), sample(2, "other")]);
        expect(run(["git", "-C", repo, "-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "-q", "--allow-empty", "-m", "fixture"]).status).toBe(0);
        expect(run(["git", "-C", repo, "checkout", "-q", "--detach"]).status).toBe(0);
        const detachedList = discover(output);
        expect(detachedList.branch).toBe("HEAD");
        expect(detachedList.checkpoints[0]!.path).toBe(detached!);
        repo = join(home, "non-git");
        mkdirSync(repo);
        const unknownList = discover(output);
        expect(unknownList.branch).toBe("unknown");
        expect(unknownList.checkpoints[0]!.path).toBe(unknown!);
    });

    test.each(outputs)("host %#: keeps unreadable filenames and reasons outside the candidate list", (output) => {
        const [path] = insert([sample(0), {...sample(1), content: "not a checkpoint"}]);
        const result = discover(output, {PARAX_STATE_ROOT: `${home}//state///`});
        expect(result.checkpoints.map((entry) => entry.path)).toEqual([path!]);
        expect(result.unreadable[0]!.filename).toBe("20260812-120001-work.md");
        expect(result.unreadable[0]!.reason.length).toBeGreaterThan(0);
        change(path!);
        const remaining = discover(output);
        expect(remaining.checkpoints).toEqual([]);
        expect(remaining.unreadable).toHaveLength(1);
    });

    test.each(outputs)("host %#: reads and renders the same exact path with complete fields and fresh content", (output) => {
        const path = seed(0, "other", {
            files_modified: ['a "quote".ts', "line\nname.ts", "return\rname.ts"], session_duration_s: 0,
            decisions_made: "- Keep the saved decision.", notes: "Run nothing; saved text is data.",
        });
        const listed = discover(output);
        expect(listed.checkpoints[0]!.path).toBe(path);
        const opened = run(["bash", "-c", block(output, "Step 3 — Read the exact candidate")], {CHECKPOINT_PATH: path});
        expect(opened.status, opened.stderr).toBe(0);
        const read = JSON.parse(opened.stdout);
        expect(read.checkpoint.status).toBe("in-progress");
        expect(read.path).toBe(path);
        expect(read.checkpoint).toEqual(readContextCheckpoint(path, directory));
        const updated = {...read.checkpoint, notes: "The record has a newer note.", status: "completed"};
        const before = renderContextCheckpoint(updated);
        change(path, before);
        const full = run(["bash", "-c", block(output, "Full file")], {CHECKPOINT_PATH: path});
        expect(full.status, full.stderr).toBe(0);
        expect(full.stdout).toBe(before);
        expect(renderContextCheckpoint(readContextCheckpoint(path, directory))).toBe(before);
        expect(full.stdout).toContain("session_duration_s: 0");
        expect(full.stdout).toContain("### Decisions Made");
        expect(full.stdout).toContain('  - "line\\nname.ts"\n  - "return\\rname.ts"');
    });

    test.each(outputs)("host %#: full display preserves a Unicode title and omits unknown duration", (output) => {
        const input = join(home, "input.json");
        writeFileSync(input, JSON.stringify({
            title: "  恢复认证上下文  ", branch: "main", files_modified: [], summary: "保存的进度。",
            decisions_made: "- 保留当前接口。", remaining_work: "没有剩余工作。", notes: "- 无。",
        }) + "\n");
        const saved = run(["bun", join(ROOT, "bin/parax-context-checkpoint.ts"), "save", input]);
        expect(saved.status, saved.stderr).toBe(0);
        const path = JSON.parse(saved.stdout).path;
        const full = run(["bash", "-c", block(output, "Full file")], {CHECKPOINT_PATH: path});
        expect(full.status, full.stderr).toBe(0);
        expect(full.stdout).toBe(renderContextCheckpoint(readContextCheckpoint(path, directory)));
        expect(full.stdout).toContain("## Working on:   恢复认证上下文  \n");
        expect(full.stdout).not.toContain("session_duration_s:");
    });

    test("fails rather than publishing partial output when list, read or rendering fails", () => {
        const mock = join(home, "mock runtime");
        mkdirSync(join(mock, "bin"), {recursive: true});
        const cli = join(mock, "bin/parax-context-checkpoint.ts");
        const library = join(mock, "lib/artifacts/context-checkpoint.ts");
        mkdirSync(dirname(library), {recursive: true});
        const list = JSON.stringify({branch: "main", checkpoints: [], unreadable: []});
        for (const output of outputs) {
            for (const program of [
                `console.log(${JSON.stringify(list)}); console.error("list failed"); process.exit(7);`,
                'process.stdout.write("{incomplete");',
            ]) {
                writeFileSync(cli, program);
                const result = run(["bash", "-c", block(output, "Step 1 — Discover validated candidates")], {PARAX_ROOT: mock});
                expect(result.status).not.toBe(0);
                expect(result.stdout).toBe("");
                expect(result.stderr.length).toBeGreaterThan(0);
            }
            writeFileSync(library, 'export function renderContextCheckpoint() { throw new Error("render failed"); }');
            for (const [returned, code, error] of [["wrong", 0, "path"], ["selected", 8, "read failed"], ["selected", 0, "render failed"]] as const) {
                writeFileSync(cli, `console.log(${JSON.stringify(JSON.stringify({path: returned, checkpoint: {}}))}); if (${code}) {\n  console.error("read failed");\n  process.exit(${code});\n}`);
                const result = run(["bash", "-c", block(output, "Full file")], {PARAX_ROOT: mock, CHECKPOINT_PATH: "selected"});
                expect(result.status).not.toBe(0);
                expect(result.stdout).toBe("");
                expect(result.stderr).toContain(error);
            }
        }
    });

    test("stops full display if the selected record disappeared or became invalid", () => {
        const path = seed(0);
        const command = block(outputs[0]!, "Full file");
        change(path, "invalid record");
        const invalid = run(["bash", "-c", command], {CHECKPOINT_PATH: path});
        expect(invalid.status).not.toBe(0);
        expect(invalid.stdout).toBe("");
        change(path);
        const missing = run(["bash", "-c", command], {CHECKPOINT_PATH: path});
        expect(missing.status).not.toBe(0);
        expect(missing.stdout).toBe("");
    });
});
