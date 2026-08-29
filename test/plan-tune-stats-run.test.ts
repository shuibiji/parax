/**
 * @fileoverview 验证 Plan Tune 通过问题日志 CLI 获取严格统计
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const LOG_BIN = join(ROOT, "bin", "parax-question-log.ts");
const GENERATED_SKILL = join(ROOT, "skills", "plan-tune", "SKILL.md");

let home = "";
let repo = UNINITIALIZED_DIR;
let stateRoot = "";

/**
 * 从生成产物提取问题统计命令
 * @returns 问题统计命令
 */
function extractStatsBash(): string {
    const lines = readFileSync(GENERATED_SKILL, "utf8").split("\n");
    const start = lines.findIndex((line) => line.includes("parax-question-log.ts --stats"));
    if (start < 0) {
        throw new Error("question statistics command is missing from plan-tune/SKILL.md");
    }
    const end = lines.findIndex((line, index) => index > start && line.trim() === "```");
    if (end < 0) {
        throw new Error("question statistics command has no closing fence");
    }
    return lines.slice(start, end).join("\n");
}

/**
 * 构建子进程环境
 * @param overrides 环境变量覆盖值
 * @returns 子进程环境
 */
function childEnv(overrides: Record<string, string> = {}): Record<string, string> {
    return {
        ...process.env,
        HOME: home,
        PARAX_ROOT: ROOT,
        PARAX_STATE_ROOT: stateRoot,
        ...overrides,
    } as Record<string, string>;
}

/**
 * 运行生成的问题统计命令
 * @param overrides 环境变量覆盖值
 * @returns 命令结果
 */
function runStats(overrides: Record<string, string> = {}) {
    const result = Bun.spawnSync(["bash", "-c", extractStatsBash()], {
        cwd: repo,
        env: childEnv(overrides),
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        status: result.exitCode,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
    };
}

/**
 * 写入一条规范问题日志
 * @param overrides 字段覆盖值
 */
function writeRecord(overrides: Record<string, unknown> = {}): void {
    const payload = JSON.stringify({
        skill: "plan",
        question_id: "plan-choice",
        question_summary: "Choose a plan direction",
        user_choice: "accept",
        ...overrides,
    });
    const result = Bun.spawnSync([process.execPath, LOG_BIN, payload], {
        cwd: repo,
        env: childEnv(),
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
}

/**
 * 返回当前测试的问题日志路径
 * @returns 问题日志路径
 */
function logFile(): string {
    const projects = join(stateRoot, "projects");
    const slugs = readdirSync(projects);
    expect(slugs).toHaveLength(1);
    return join(projects, slugs[0]!, "question-log.jsonl");
}

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-tune-home-"));
    repo = mkdtempSync(join(tmpdir(), "parax-tune-repo-"));
    stateRoot = join(home, ".parax");
    mkdirSync(stateRoot, {recursive: true});
    Bun.spawnSync(["git", "init", "-q"], {cwd: repo});
    Bun.spawnSync(["git", "commit", "-q", "--allow-empty", "-m", "x"], {
        cwd: repo,
        env: {
            ...process.env,
            GIT_AUTHOR_NAME: "t",
            GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t",
            GIT_COMMITTER_EMAIL: "t@t",
        },
    });
});

afterEach(() => {
    for (const directory of [home, repo]) {
        rmSync(directory, {recursive: true, force: true});
    }
});

describe("Plan Tune Question Log consumer", () => {
    test("returns an explicit absent state without shell-side parsing", () => {
        const result = runStats();
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({
            status: "absent",
            record_count: 0,
            question_count: 0,
            rows: [],
        });
    });

    test("returns strict TypeScript statistics for every question", () => {
        writeRecord({
            source: "hook",
            tool_use_id: "tool-1",
            recommended: "accept",
        });
        writeRecord({
            source: "hook",
            tool_use_id: "tool-2",
            user_choice: "revise",
            recommended: "accept",
        });
        writeRecord({
            question_id: "second-choice",
            source: "auto-decided",
            tool_use_id: "tool-3",
            recommended: "accept",
        });

        const result = runStats();
        expect(result.status, result.stderr).toBe(0);
        const output = JSON.parse(result.stdout) as {
            status: string;
            record_count: number;
            rows: Array<Record<string, unknown>>;
        };
        expect(output.status).toBe("ready");
        expect(output.record_count).toBe(3);
        expect(output.rows[0]).toMatchObject({
            question_id: "plan-choice",
            count: 2,
            followed: 1,
            overridden: 1,
        });
        expect(output.rows[1]).toMatchObject({
            question_id: "second-choice",
            auto_decided: 1,
        });
    });

    test("stops instead of showing partial statistics for malformed bytes", () => {
        writeRecord();
        const file = logFile();
        writeFileSync(file, `${readFileSync(file, "utf8")}not-json\n`);

        const result = runStats();
        expect(result.status).toBe(1);
        expect(result.stdout).toBe("");
        expect(result.stderr).toContain("corrupt question log");
        expect(result.stderr).toContain(file);
    });

    test("honors PARAX_STATE_ROOT paths containing a single quote", () => {
        const sandbox = mkdtempSync(join(tmpdir(), "parax-tune-quote-"));
        const quotedRoot = join(sandbox, "O'Brien", ".parax");
        try {
            mkdirSync(quotedRoot, {recursive: true});
            const result = runStats({PARAX_STATE_ROOT: quotedRoot});
            expect(result.status, result.stderr).toBe(0);
            expect(JSON.parse(result.stdout)).toMatchObject({status: "absent"});
        } finally {
            rmSync(sandbox, {recursive: true, force: true});
        }
    });

    test("generated Skill delegates paths fields and parsing to TypeScript", () => {
        const source = readFileSync(GENERATED_SKILL, "utf8");
        const command = extractStatsBash();
        expect(command).toContain("parax-question-log.ts --stats");
        expect(command).not.toMatch(/SLUG=|_LOG=|bun -e|readFileSync|JSON\.parse/);
        expect(source).toContain('`status:"absent"`');
        expect(source).toContain('`status:"ready"`');
        expect(source).toContain("present malformed log is never treated as absent");
        expect(source).not.toMatch(/PARTIAL_LOG|CORRUPT_LOG|only the readable records/);
    });
});
