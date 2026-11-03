/**
 * @fileoverview 验证 Learn 两宿主接线和模板命令的真实读写、导出与失败处理
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {buildExternalSkill, renderTemplate, skillPreambleContractErrors} from "../scripts/gen-skill-docs.ts";
import {rewriteClaudeSkillInvocations} from "../scripts/host-docs.ts";
import {getQuestion} from "../scripts/question-registry.ts";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE = join(ROOT, "skills", "learn", "SKILL.md.tmpl");
const source = readFileSync(TEMPLATE, "utf8");
const outputs = [
    rewriteClaudeSkillInvocations(renderTemplate(source, "learn"), ["learn"]),
    buildExternalSkill(getHostConfig("codex"), "learn", TEMPLATE, ROOT).files[0]!.content,
];
let home: string;
let file: string;
let env: NodeJS.ProcessEnv;

/**
 * 提取业务章节
 * @param output 生成后的完整内容
 * @param heading 二级标题
 */
function section(output: string, heading: string): string {
    const start = output.indexOf(`\n## ${heading}\n`);
    expect(start, heading).toBeGreaterThan(-1);
    const end = output.indexOf("\n## ", start + 1);
    return output.slice(start, end < 0 ? undefined : end);
}

/**
 * 提取章节中的固定命令
 * @param output 生成后的完整内容
 * @param heading 二级标题
 * @param index 命令在该章节中的序号
 */
function block(output: string, heading: string, index = 0): string {
    const blocks = [...section(output, heading).matchAll(/```bash\n([\s\S]*?)```/g)];
    expect(blocks.length, heading).toBeGreaterThan(index);
    return blocks[index]![1]!;
}

/**
 * 在隔离项目中执行命令
 * @param args 命令和参数
 * @param overrides 本次调用的环境变量
 * @param input 标准输入
 */
function run(args: string[], overrides: NodeJS.ProcessEnv = {}, input?: string) {
    const result = Bun.spawnSync(args, {
        cwd: home,
        env: {...env, ...overrides},
        ...(input === undefined ? {} : {stdin: Buffer.from(input)}),
        stdout: "pipe",
        stderr: "pipe",
    });
    return {code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString()};
}

/**
 * 用生产写入器准备经验
 * @param record 记录的语义字段
 */
function seed(record: Record<string, unknown>): void {
    const result = run([process.execPath, join(ROOT, "bin", "parax-learning.ts"), "log"], {}, JSON.stringify(record));
    expect(result.code, result.stderr).toBe(0);
}

/**
 * 执行模板命令并解析成功结果
 * @param output 生成后的完整内容
 * @param heading 二级标题
 * @param index 命令序号
 * @param overrides 本次调用的环境变量
 */
function resultJson(output: string, heading: string, index = 0, overrides: NodeJS.ProcessEnv = {}) {
    const result = run(["bash", "-c", block(output, heading, index)], overrides);
    expect(result.code, result.stderr).toBe(0);
    return JSON.parse(result.stdout);
}

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-learn-flow-"));
    const runtime = join(home, "runtime with spaces");
    symlinkSync(ROOT, runtime, "dir");
    env = {...process.env, HOME: home, TMPDIR: home, PARAX_ROOT: runtime,
        PARAX_STATE_ROOT: join(home, "state"), PARAX_PROJECT_SLUG: "learn-fixture",
        SLUG: undefined, GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined,
        GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null"};
    file = join(home, "state", "projects", "learn-fixture", "learnings.jsonl");
});

afterEach(() => {
    rmSync(home, {recursive: true, force: true});
});

describe("Learn generated contract", () => {
    test("uses tier two then prior learning and the current-project management entry", () => {
        expect(skillPreambleContractErrors(source, "learn")).toEqual([]);
        expect(source).toContain("preamble-tier: 2");
        expect(source.indexOf("{{PREAMBLE}}")).toBeLessThan(source.indexOf("{{PRIOR_LEARNINGS}}"));
        for (const [index, output] of outputs.entries()) {
            expect(output).not.toContain("{{");
            expect(output).toContain("## Question Tuning");
            expect(output).toContain("## Completion Status Protocol");
            const body = index === 0 ? "# /parax:learn" : "# $parax-learn";
            expect(output.indexOf("_Prior learnings_")).toBeLessThan(output.indexOf(body));
            expect(output).toContain("with or without a Plan");
            expect(output).toContain("fresh current-project read");
            expect(output).toContain("Cross-project prior learnings");
            for (const heading of ["Browse and search", "Prune", "Export", "Stats", "Manual add and updates"]) {
                expect(section(output, heading)).not.toContain("--cross-project");
            }
        }
    });

    test("uses both existing one-way questions and preserves all decision exits", () => {
        expect(getQuestion("learn-prune-remove")).toMatchObject({door_type: "one-way", options: ["remove", "keep", "update"]});
        expect(getQuestion("learn-export-overwrite")).toMatchObject({door_type: "one-way", options: ["append", "replace"]});
        for (const output of outputs) {
            expect(output).toContain("<parax-qid:learn-prune-remove>");
            expect(output).toContain("<parax-qid:learn-export-overwrite>");
            expect(output).toContain("a pending question remains pending");
            expect(output).toContain("one-way: the user must answer");
            const prune = section(output, "Prune").replace(/\s+/g, " ");
            for (const rule of ["literal path", "do not authorize a Glob pattern", "unconfirmed, not deleted files",
                "With no files, skip this check", "actual semantic contradiction", "both type/key identities",
                "Keep leaves the record unchanged", "Update waits for the user's correction",
                "EVERY history line", "revive a superseded older line", "NEVER used to auto-delete"]) {
                expect(prune).toContain(rule);
            }
            const exported = section(output, "Export").replace(/\s+/g, " ");
            for (const rule of ["before asking", "read it completely", "Only view or cancel means no write",
                "content changed before writing", "read the same target back", "not success", "source ledger is unchanged"]) {
                expect(exported).toContain(rule);
            }
            expect(section(output, "Manual add and updates")).toContain("Do not automatically repeat writes or promise rollback");
            expect(output).not.toContain("loadLearnings");
            expect(output).not.toContain("ledger failed strict parsing");
        }
    });
});

describe("Learn generated commands", () => {
    test("keeps absent ledgers empty and reports complete zero statistics", () => {
        for (const output of outputs) {
            expect(resultJson(output, "Browse and search")).toEqual([]);
            expect(resultJson(output, "Prune")).toEqual([]);
            const stats = resultJson(output, "Stats");
            expect(Object.keys(stats)).toEqual(["rawCount", "visibleCount", "averageConfidence", "byType", "bySource"]);
            expect(stats).toMatchObject({rawCount: 0, visibleCount: 0, averageConfidence: 0});
            const exported = run(["bash", "-c", block(output, "Export")]);
            expect(exported.code, exported.stderr).toBe(0);
            expect(exported.stdout.trim()).toBe("");
        }
        expect(existsSync(file)).toBe(false);
    });

    test("uses operation limits and never imports peer records into management results", () => {
        for (let index = 0; index < 55; index++) {
            seed({type: "tool", key: `item-${index}`, insight: `sample ${index}`, confidence: 8, source: "user-stated"});
        }
        const peer = join(home, "state", "projects", "peer");
        mkdirSync(peer, {recursive: true});
        writeFileSync(join(peer, "learnings.jsonl"), JSON.stringify({type: "tool", key: "peer-only", insight: "sample", confidence: 10, trusted: true}) + "\n");
        const original = readFileSync(file, "utf8");
        for (const output of outputs) {
            expect(resultJson(output, "Browse and search")).toHaveLength(20);
            expect(resultJson(output, "Browse and search", 1, {QUERY: "SAMPLE"})).toHaveLength(20);
            expect(resultJson(output, "Browse and search", 1, {QUERY: "peer-only"})).toEqual([]);
            expect(resultJson(output, "Prune")).toHaveLength(55);
            expect(resultJson(output, "Stats")).toMatchObject({rawCount: 55, visibleCount: 55});
            const exported = run(["bash", "-c", block(output, "Export")]);
            expect(exported.code, exported.stderr).toBe(0);
            expect(exported.stdout.match(/^- \*\*/gm)).toHaveLength(50);
            expect(exported.stdout).not.toContain("peer-only");
        }
        expect(readFileSync(file, "utf8")).toBe(original);
    });

    test("forwards exact stdin records and identities through log and remove", () => {
        for (const [index, output] of outputs.entries()) {
            const record = {type: "preference", key: `User-Choice_${index}`, insight: "注释用自然中文", confidence: 10,
                source: "user-stated", skill: "learn", files: ['src/a[1]"\\.ts']};
            const command = block(output, "Manual add and updates");
            const saved = run(["bash", "-c", command], {RECORD_JSON: JSON.stringify(record)});
            expect(saved.code, saved.stderr).toBe(0);
            const updated = {...record, insight: "代码和固定输出用英文"};
            expect(run(["bash", "-c", command], {RECORD_JSON: JSON.stringify(updated)}).code).toBe(0);
            expect(resultJson(output, "Browse and search")[0]).toMatchObject({...updated, trusted: true});
            const removed = run(["bash", "-c", block(output, "Prune", 1)], {IDENTITY_JSON: JSON.stringify({type: record.type, key: record.key})});
            expect(removed.code, removed.stderr).toBe(0);
            expect(removed.stdout).toBe("REMOVED: 2\n");
            expect(resultJson(output, "Browse and search")).toEqual([]);
        }
    });

    test("renders every type in fixed order and preserves literal content and search order", () => {
        for (const type of ["investigation", "operational", "tool", "architecture", "preference", "pitfall", "pattern"]) {
            seed({type, key: type, insight: `content ${type}`, confidence: 8, source: "user-stated"});
        }
        seed({type: "pattern", key: "first", insight: "higher score", confidence: 10, source: "user-stated"});
        appendFileSync(file, JSON.stringify({type: "custom#type", key: "odd*key", insight: "字面 # heading\nnext <b> &amp;", confidence: 7}) + "\n");
        appendFileSync(file, JSON.stringify({type: "__proto__", key: "other", insight: "another type", confidence: 6}) + "\n");
        for (const output of outputs) {
            const result = run(["bash", "-c", block(output, "Export")]);
            expect(result.code, result.stderr).toBe(0);
            expect(result.stdout.match(/^### .+$/gm)).toEqual(["### Patterns", "### Pitfalls", "### Preferences",
                "### Architecture", "### Tools", "### Operational", "### Investigation", "### custom&#35;type", "### &#95;&#95;proto&#95;&#95;"]);
            expect(result.stdout.match(/^## /gm)).toHaveLength(1);
            expect(result.stdout.match(/^- \*\*/gm)).toHaveLength(10);
            expect(result.stdout).toContain("### Patterns\n- **first**: higher score (confidence: 10/10)\n- **pattern**");
            expect(result.stdout).toContain("### Preferences\n- **preference**: content preference\n");
            expect(result.stdout).toContain("- **odd&#42;key**: 字面 &#35; heading&#10;next &#60;b&#62; &#38;amp&#59; (confidence: 7/10)");
        }
    });

    test("does not publish export output after a failed search or invalid renderer input", () => {
        const bin = join(home, "fake-bin");
        mkdirSync(bin);
        writeFileSync(join(bin, "bun"), '#!/bin/bash\nif [ "$1" = "-e" ]; then\n  exec "$REAL_BUN" "$@"\nfi\nprintf \'%s\' "$PAYLOAD"\nexit "$SEARCH_EXIT"\n', {mode: 0o755});
        for (const output of outputs) {
            for (const [payload, status] of [["[]", "3"], ["[", "0"], ["{}", "0"], ["[null]", "0"],
                ['[{"type":"tool","key":"x","_effectiveConfidence":null}]', "0"]]) {
                const result = run(["bash", "-c", block(output, "Export")], {PATH: `${bin}:${env.PATH}`,
                    REAL_BUN: process.execPath, PAYLOAD: payload, SEARCH_EXIT: status});
                expect(result.code).not.toBe(0);
                expect(result.stdout).toBe("");
            }
        }
    });
});
