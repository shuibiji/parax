/**
 * @fileoverview 验证 plan-tune 提问统计脚本的读取、计数与隔离行为
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 从生成产物提取提问统计脚本
 * @returns 提问统计脚本
 */
function extractStatsBash(): string {
    const lines = readFileSync(join(ROOT, "skills/plan-tune/SKILL.md"), "utf8").split("\n");
    const start = lines.findIndex((line, index) =>
        line.startsWith("SLUG=$(bun") &&
        lines.slice(index, index + 3).join("\n").includes("question-log"));
    if (start < 0) {
        throw new Error("question statistics block is missing from plan-tune/SKILL.md");
    }
    const end = lines.findIndex((line, index) => index > start && line.trim() === "```");
    if (end < 0) {
        throw new Error("question statistics block has no closing fence");
    }
    return lines.slice(start, end).join("\n");
}

let home = "";
let repo = UNINITIALIZED_DIR;
let slug = "";

/**
 * 运行统计脚本并返回完整终端结果
 * @param env 环境变量覆盖值
 * @returns 退出状态与标准输出和错误输出
 */
function runFull(env: Record<string, string> = {}): {status: number; stdout: string; stderr: string} {
    const result = Bun.spawnSync(["bash", "-c", extractStatsBash()], {
        cwd: repo,
        env: {
            ...process.env,
            HOME: home,
            PARAX_ROOT: ROOT,
            PARAX_STATE_ROOT: join(home, ".parax"),
            ...env,
        },
        stdout: "pipe",
        stderr: "pipe",
    });
    const decoder = new TextDecoder();
    return {
        status: result.exitCode,
        stdout: decoder.decode(result.stdout).trim(),
        stderr: decoder.decode(result.stderr).trim(),
    };
}

/**
 * 运行统计脚本并返回标准输出
 * @param env 环境变量覆盖值
 * @returns 标准输出
 */
function run(env: Record<string, string> = {}): string {
    return runFull(env).stdout;
}

/**
 * 写入测试使用的提问日志
 * @param lines 日志行
 * @param root 状态根目录
 */
function writeLog(lines: string[], root = join(home, ".parax")): void {
    const dir = join(root, "projects", slug);
    mkdirSync(dir, {recursive: true});
    writeFileSync(join(dir, "question-log.jsonl"), `${lines.join("\n")}\n`);
}

/**
 * 构造一条提问记录
 * @param overrides 字段覆盖值
 * @returns JSONL 记录
 */
const rec = (overrides: Record<string, unknown> = {}): string => JSON.stringify({
    question_id: "q1",
    skill: "plan",
    question_summary: "要不要 A",
    ...overrides,
});

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-tune-home-"));
    repo = mkdtempSync(join(tmpdir(), "parax-tune-repo-"));
    Bun.spawnSync(["git", "init", "-q"], {cwd: repo});
    Bun.spawnSync(["git", "commit", "-q", "--allow-empty", "-m", "x"], {
        cwd: repo,
        env: {...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t"},
    });
    // 使用生产逻辑计算测试日志的项目标识
    const p = Bun.spawnSync(["bash", "-c",
        `SLUG=$(bun ${ROOT}/bin/parax-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)" 2>/dev/null || echo unknown); echo $SLUG`],
    {cwd: repo, stdout: "pipe"});
    slug = new TextDecoder().decode(p.stdout).trim();
});

afterEach(() => {
    for (const d of [home, repo]) {
        rmSync(d, {recursive: true, force: true});
    }
});

describe("missing log output", () => {
    test("reports NO_LOG when the log file is absent", () => {
        expect(run()).toBe("NO_LOG");
    });
});

describe("malformed log handling", () => {
    test("keeps valid records when one line is not JSON", () => {
        writeLog([
            rec({followed_recommendation: true}),
            "not JSON",
            rec({followed_recommendation: false}),
        ]);
        const output = run();
        expect(output).toContain("2x  q1");
        expect(output).toContain("followed:1 overridden:1");
        expect(output, "valid records must not emit CORRUPT_LOG").not.toContain("CORRUPT_LOG");
    });

    test("skips a truncated JSON object", () => {
        writeLog([rec({followed_recommendation: true}), '{"question_id":']);
        expect(run()).toContain("1x  q1");
    });

    test("ignores empty lines", () => {
        writeLog([rec({followed_recommendation: true}), "", "  "]);
        expect(run()).toContain("1x  q1");
    });

    test("treats whitespace-only lines as separators", () => {
        writeLog(["bad line one", "   ", "\t", "\r", "bad line two"]);
        expect(runFull().stdout, "whitespace-only lines changed the malformed count")
            .toMatch(/\bmalformed:2\b/);
    });

    test("exits cleanly after reporting valid statistics", () => {
        writeLog([rec({followed_recommendation: true})]);
        const result = runFull();
        expect(result.stdout).toContain("1x  q1");
        expect(result.status, "valid statistics returned a nonzero exit code").toBe(0);
        expect(result.stderr, "valid statistics wrote to stderr").toBe("");
    });

    test("rejects JSON values that are not records", () => {
        for (const junk of ["{}", "42", "[]", "true", '"str"', "null"]) {
            writeLog([junk, "not JSON"]);
            const output = runFull().stdout;
            expect(output, `${junk} was accepted as a record`).not.toContain("undefined");
            expect(output, `${junk} suppressed the corruption diagnostic`).toMatch(/^CORRUPT_LOG\b/);
        }
    });

    test("reports partial corruption while preserving readable records", () => {
        writeLog([rec({question_id: "q1"}), "bad-1", "bad-2", "bad-3"]);
        const output = runFull().stdout;
        expect(output, "three malformed records were not reported").toMatch(/^PARTIAL_LOG\b/);
        expect(output).toContain("malformed:3");
        expect(output).toContain("valid:1");
        expect(output, "the readable record was not included").toContain("1x  q1");
        expect(output).not.toContain("CORRUPT_LOG");
    });

    test("keeps a whitespace-only file empty and valid", () => {
        writeLog(["   ", "\t", ""]);
        const result = runFull();
        expect(result.stdout, "whitespace was reported as corruption").not.toContain("CORRUPT_LOG");
        expect(result.stdout, "whitespace produced a fabricated statistic").toBe("");
        expect(result.status).toBe(0);
    });

    test("preserves a constructor question id", () => {
        writeLog([rec({question_id: "constructor", followed_recommendation: true})]);
        const output = runFull().stdout;
        expect(output, "the constructor record disappeared").toContain("1x  constructor");
        expect(output, "a valid constructor record was reported as corrupt").not.toContain("CORRUPT_LOG");
    });

    test("counts valid records accurately when malformed lines are present", () => {
        writeLog([rec({question_id: "constructor"}), "not JSON"]);
        const output = runFull().stdout;
        expect(output, "a valid record produced CORRUPT_LOG").not.toContain("CORRUPT_LOG");
        expect(output).toContain("1x  constructor");
    });

    test("reports CORRUPT_LOG when every record is malformed", () => {
        writeLog(["bad line one", "bad line two"]);
        const result = runFull();
        expect(result.stdout, "fully malformed logs produced no diagnostic")
            .toMatch(/^CORRUPT_LOG\b/);
        expect(result.stdout, "malformed record count is missing").toContain("malformed:2");
        expect(result.stdout, "valid record count is missing").toContain("valid:0");
        expect(result.stdout).not.toBe("NO_LOG");
        expect(result.status, "corrupt statistics blocked the session").toBe(0);
        expect(result.stderr, "corruption diagnostics were written to stderr").toBe("");
    });
});

describe("tri-state recommendation counts", () => {
    test("does not count missing followed_recommendation in either outcome", () => {
        writeLog([rec(), rec(), rec({followed_recommendation: true})]);
        const output = run();
        expect(output).toContain("3x  q1");
        expect(output, "missing values were counted as followed or overridden")
            .toContain("followed:1 overridden:0");
    });

    test("counts auto-decided records only when present", () => {
        writeLog([rec({source: "auto-decided"}), rec({followed_recommendation: true})]);
        expect(run()).toContain("auto-decided:1");
    });

    test("omits the auto-decided column when the count is zero", () => {
        writeLog([rec({followed_recommendation: true})]);
        expect(run()).not.toContain("auto-decided");
    });

    test("sorts records by descending frequency", () => {
        writeLog([
            rec({question_id: "few"}),
            rec({question_id: "many"}),
            rec({question_id: "many"}),
            rec({question_id: "many"}),
        ]);
        const output = run();
        expect(output.indexOf("many")).toBeLessThan(output.indexOf("few"));
    });

    test("prints a statistics line and summary for each question", () => {
        writeLog([rec({followed_recommendation: true})]);
        const lines = run().split("\n");
        expect(lines.length).toBe(2);
        expect(lines[0]).toContain("q1");
        expect(lines[1]!.trim()).toBe("要不要 A");
    });

    test("limits output to twenty questions", () => {
        writeLog(Array.from({length: 25}, (_, index) => rec({question_id: `q${index}`})));
        expect(run().split("\n").length, "twenty-five questions were not truncated").toBe(40);
    });
});

describe("state root isolation", () => {
    test("honors PARAX_STATE_ROOT", () => {
        const alternateRoot = mkdtempSync(join(tmpdir(), "parax-tune-alt-"));
        writeLog([rec({followed_recommendation: true})], alternateRoot);
        expect(run({PARAX_STATE_ROOT: alternateRoot}), "PARAX_STATE_ROOT was ignored")
            .toContain("1x  q1");
        rmSync(alternateRoot, {recursive: true, force: true});
    });

    test("falls back to HOME/.parax when the override is empty", () => {
        writeLog([rec({followed_recommendation: true})]);
        const result = Bun.spawnSync(["bash", "-c", extractStatsBash()], {
            cwd: repo,
            env: {...process.env, HOME: home, PARAX_ROOT: ROOT, PARAX_STATE_ROOT: ""},
            stdout: "pipe",
        });
        expect(new TextDecoder().decode(result.stdout)).toContain("1x  q1");
    });

    test("keeps override precedence in the generated script", () => {
        expect(extractStatsBash()).toContain('${PARAX_STATE_ROOT:-$HOME/.parax}');
    });

    test("supports state paths containing a single quote", () => {
        const sandbox = mkdtempSync(join(tmpdir(), "parax-tune-quote-"));
        const root = join(sandbox, "O'Brien", ".parax");
        try {
            writeLog([rec({followed_recommendation: true})], root);
            const result = Bun.spawnSync(["bash", "-c", extractStatsBash()], {
                cwd: repo,
                env: {
                    ...process.env,
                    HOME: home,
                    PARAX_ROOT: ROOT,
                    PARAX_STATE_ROOT: root,
                },
                stdout: "pipe",
                stderr: "pipe",
            });
            const decoder = new TextDecoder();
            expect(decoder.decode(result.stdout).trim(), "quoted path produced no output")
                .toContain("1x  q1");
            expect(decoder.decode(result.stderr), "quoted path produced a syntax error")
                .not.toMatch(/SyntaxError|error:/i);
        } finally {
            rmSync(sandbox, {recursive: true, force: true});
        }
    });
});

describe("generated handling instructions", () => {
    /**
     * 读取生成后的 plan-tune Skill
     * @returns Skill 正文
     */
    const prose = (): string => readFileSync(join(ROOT, "skills/plan-tune/SKILL.md"), "utf8");

    /**
     * 截取指定标记的处置段落
     * @param marker 段落标记
     * @returns 处置段落
     */
    function handling(marker: string): string {
        const source = prose();
        const start = source.indexOf(marker);
        expect(start, `handling block is missing for ${marker}`).toBeGreaterThan(-1);
        const end = source.indexOf("\n\n", start);
        return source.slice(start, end > start ? end : undefined);
    }

    test("defines handling for both terminal markers", () => {
        expect(prose(), "NO_LOG handling is missing").toMatch(/If `NO_LOG`/);
        expect(prose(), "CORRUPT_LOG handling is missing").toMatch(/If `CORRUPT_LOG`/);
    });

    test("distinguishes corrupt logs from missing data", () => {
        expect(prose()).toMatch(/NOT the same as\s*having no questions yet/);
        expect(prose(), "corrupt logs may be presented as no data yet")
            .toMatch(/Do not present\s*it as "no data yet"/);
    });

    test("defines distinct handling for every output state", () => {
        const source = prose();
        expect(source, "PARTIAL_LOG handling is missing").toMatch(/If `PARTIAL_LOG`/);
        expect(source, "empty-output handling is missing").toMatch(/Empty output with no marker/);
        expect(source, "handling contains a contradictory instruction")
            .not.toMatch(/ignore it and report no data/i);
        expect(source, "handling contains a stale-rule marker")
            .not.toMatch(/Obsolete rule|no longer applies/i);
    });

    test("explains that PARTIAL_LOG statistics cover readable records only", () => {
        const block = handling("If `PARTIAL_LOG`");
        expect(block, "PARTIAL_LOG is not reported before statistics")
            .toMatch(/BEFORE the statistics/);
        expect(block, "PARTIAL_LOG does not explain incomplete statistics")
            .toMatch(/only the readable records/);
    });

    test("reports the corrupt log path and malformed count", () => {
        const block = handling("If `CORRUPT_LOG`");
        expect(block, "corrupt log path is missing").toContain("question-log.jsonl");
        expect(block, "malformed count is missing").toMatch(/malformed count/);
    });
});
