#!/usr/bin/env bun
/**
 * @fileoverview 记录 Plan 和 Plan Review 的 Spec Review 统计
 */

import {
    existsSync,
    lstatSync,
    mkdirSync,
    readFileSync,
} from "node:fs";
import {basename, dirname, join, resolve} from "node:path";

import {withFileLock, writeFileAtomic} from "../lib/file-transaction.ts";
import {
    PLAN_FILE_PATTERN,
    checkPlanArtifactShape,
} from "../lib/plan-artifact.ts";
import {collaborationPaths, paraxStateRoot} from "../lib/project-settings.ts";
import {deriveSlug} from "./parax-slug.ts";

const MAX_INPUT_BYTES = 64 * 1024;
const MAX_ANALYTICS_BYTES = 16 * 1024 * 1024;
// 可以写入 Spec Review 统计的 Skill
const SPEC_REVIEW_SKILLS = ["plan", "plan-review"] as const;
const INPUT_FIELDS = [
    "iterations",
    "issues_found",
    "issues_fixed",
    "remaining",
    "quality_score",
] as const;
const RECORD_FIELDS = [
    "skill",
    "ts",
    "plan",
    ...INPUT_FIELDS,
] as const;

interface SpecReviewInput {
    iterations: number;
    issues_found: number;
    issues_fixed: number;
    remaining: number;
    quality_score: number;
}

interface SpecReviewRecord extends SpecReviewInput {
    skill: (typeof SPEC_REVIEW_SKILLS)[number];
    ts: string;
    plan: string;
}

/**
 * 判断值是否为可以写入统计的 Skill
 * @param value 待检查值
 * @returns 是否为 plan 或 plan-review
 */
function isSpecReviewSkill(value: unknown): value is SpecReviewRecord["skill"] {
    return SPEC_REVIEW_SKILLS.includes(value as SpecReviewRecord["skill"]);
}

/**
 * 判断值是否为普通对象
 * @param value 待检查值
 * @returns 是否为普通对象
 */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 校验对象字段与闭集完全一致
 * @param value 待检查对象
 * @param expected 固定字段顺序
 * @param label 错误标签
 */
function assertExactFields(
    value: Record<string, unknown>,
    expected: readonly string[],
    label: string,
): void {
    const actual = Object.keys(value);
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        throw new Error(`${label} fields must be exactly and in order: ${expected.join(", ")}`);
    }
}

/**
 * 严格读取受限文本文件
 * @param path 文件路径
 * @param label 错误标签
 * @param maxBytes 最大字节数
 * @returns 规范 UTF-8 文本
 */
function readStrictText(path: string, label: string, maxBytes: number): string {
    let stats;
    try {
        stats = lstatSync(path);
    } catch {
        throw new Error(`${label} is unreadable: ${path}`);
    }
    if (!stats.isFile()) {
        throw new Error(`${label} must be a regular file: ${path}`);
    }
    if (stats.size > maxBytes) {
        throw new Error(`${label} exceeds ${maxBytes} bytes: ${path}`);
    }
    const bytes = readFileSync(path);
    let text: string;
    try {
        text = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    } catch {
        throw new Error(`${label} must be valid UTF-8: ${path}`);
    }
    if (text.includes("\0") || text.includes("\r")) {
        throw new Error(`${label} must use LF text without NUL: ${path}`);
    }
    return text;
}

/**
 * 校验有界整数
 * @param value 待检查值
 * @param field 字段名
 * @param minimum 最小值
 * @param maximum 最大值
 * @returns 规范整数
 */
function boundedInteger(
    value: unknown,
    field: string,
    minimum: number,
    maximum = Number.MAX_SAFE_INTEGER,
): number {
    if (!Number.isSafeInteger(value) || (value as number) < minimum || (value as number) > maximum) {
        throw new Error(`${field} must be an integer from ${minimum} to ${maximum}`);
    }
    return value as number;
}

/**
 * 解析 Spec Review 统计输入
 * @param value 原始 JSON 值
 * @returns 规范统计输入
 */
export function parseSpecReviewInput(value: unknown): SpecReviewInput {
    if (!isRecord(value)) {
        throw new Error("Spec Review input must be one JSON object");
    }
    assertExactFields(value, INPUT_FIELDS, "Spec Review input");
    return {
        iterations: boundedInteger(value["iterations"], "iterations", 1, 3),
        issues_found: boundedInteger(value["issues_found"], "issues_found", 0),
        issues_fixed: boundedInteger(value["issues_fixed"], "issues_fixed", 0),
        remaining: boundedInteger(value["remaining"], "remaining", 0),
        quality_score: boundedInteger(value["quality_score"], "quality_score", 1, 10),
    };
}

/**
 * 解析并校验一条既有统计记录
 * @param value 原始 JSON 值
 * @returns 规范统计记录
 */
function parseRecord(value: unknown): SpecReviewRecord {
    if (!isRecord(value)) {
        throw new Error("Spec Review analytics row must be one JSON object");
    }
    assertExactFields(value, RECORD_FIELDS, "Spec Review analytics row");
    if (!isSpecReviewSkill(value["skill"])) {
        throw new Error("Spec Review analytics skill must be plan or plan-review");
    }
    if (
        typeof value["ts"] !== "string"
        || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value["ts"])
        || Number.isNaN(Date.parse(value["ts"]))
    ) {
        throw new Error("Spec Review analytics ts must be canonical ISO time");
    }
    if (typeof value["plan"] !== "string" || !PLAN_FILE_PATTERN.test(value["plan"])) {
        throw new Error("Spec Review analytics plan must be a Plan basename");
    }
    return {
        skill: value["skill"],
        ts: value["ts"],
        plan: value["plan"],
        ...parseSpecReviewInput(Object.fromEntries(
            INPUT_FIELDS.map((field) => [field, value[field]]),
        )),
    };
}

/**
 * 读取并校验统计输入文件
 * @param path 输入 JSON 路径
 * @returns 规范统计输入
 */
function readInput(path: string): SpecReviewInput {
    const text = readStrictText(resolve(path), "Spec Review input", MAX_INPUT_BYTES);
    let value: unknown;
    try {
        value = JSON.parse(text) as unknown;
    } catch {
        throw new Error("Spec Review input must be valid JSON");
    }
    return parseSpecReviewInput(value);
}

/**
 * 校验并返回正式 Plan 文件名
 * @param rawPath 正式 Plan 路径
 * @returns Plan basename
 */
function planBasename(rawPath: string): string {
    const path = resolve(rawPath);
    const slug = deriveSlug();
    if (
        dirname(path) !== collaborationPaths(repositoryRoot(), slug).planDir
        || !PLAN_FILE_PATTERN.test(basename(path))
    ) {
        throw new Error("Spec Review input has an invalid Plan path");
    }
    const text = readStrictText(path, "Spec Review Plan", MAX_ANALYTICS_BYTES);
    const problems = checkPlanArtifactShape(text);
    if (problems.length > 0) {
        throw new Error(problems.map((problem) => `INVALID_PLAN_ARTIFACT: ${problem}`).join("\n"));
    }
    return basename(path);
}

/**
 * 读取当前仓库最上层目录
 * @returns 规范绝对路径
 */
function repositoryRoot(): string {
    const result = Bun.spawnSync(["git", "rev-parse", "--show-toplevel"], {
        stdout: "pipe",
        stderr: "pipe",
    });
    if (result.exitCode !== 0 || result.stdout.toString().trim().length === 0) {
        throw new Error("cannot resolve current Git repository root");
    }
    return resolve(result.stdout.toString().trim());
}

/**
 * 返回 Spec Review 统计文件路径
 * @returns 规范绝对路径
 */
function analyticsPath(): string {
    return join(paraxStateRoot(), "analytics", "spec-review.jsonl");
}

/**
 * 严格读取全部 Spec Review 记录
 * @param path 统计文件路径
 * @returns 规范记录
 */
function readRecords(path: string): SpecReviewRecord[] {
    if (!existsSync(path)) {
        return [];
    }
    const text = readStrictText(path, "Spec Review analytics", MAX_ANALYTICS_BYTES);
    if (text.length > 0 && (!text.endsWith("\n") || text.endsWith("\n\n"))) {
        throw new Error("Spec Review analytics must use one LF after every record");
    }
    return text.length === 0
        ? []
        : text.slice(0, -1).split("\n").map((line, index) => {
            let value: unknown;
            try {
                value = JSON.parse(line) as unknown;
            } catch {
                throw new Error(`Spec Review analytics line ${index + 1} must be valid JSON`);
            }
            return parseRecord(value);
        });
}

/**
 * 按固定字段顺序序列化统计记录
 * @param record 规范统计记录
 * @returns 单行 JSON
 */
function serializeRecord(record: SpecReviewRecord): string {
    return JSON.stringify({
        skill: record.skill,
        ts: record.ts,
        plan: record.plan,
        iterations: record.iterations,
        issues_found: record.issues_found,
        issues_fixed: record.issues_fixed,
        remaining: record.remaining,
        quality_score: record.quality_score,
    });
}

/**
 * 写入一条 Spec Review 统计记录
 * @param skill 写入统计的 Skill
 * @param rawPlanPath 正式 Plan 路径
 * @param inputPath 统计输入路径
 * @returns 写入路径和规范记录
 */
function writeMetrics(
    skill: SpecReviewRecord["skill"],
    rawPlanPath: string,
    inputPath: string,
): {analyticsPath: string; record: SpecReviewRecord} {
    const input = readInput(inputPath);
    const plan = planBasename(rawPlanPath);
    const record: SpecReviewRecord = {
        skill,
        ts: new Date().toISOString(),
        plan,
        ...input,
    };
    const path = analyticsPath();
    return withFileLock(path, "Spec Review analytics write", () => {
        const records = readRecords(path);
        const content = `${records.map(serializeRecord).concat(serializeRecord(record)).join("\n")}\n`;
        if (Buffer.byteLength(content, "utf8") > MAX_ANALYTICS_BYTES) {
            throw new Error(`Spec Review analytics exceeds ${MAX_ANALYTICS_BYTES} bytes`);
        }
        mkdirSync(dirname(path), {recursive: true});
        writeFileAtomic(path, content, 0o600);
        const readback = readRecords(path);
        if (readback.length !== records.length + 1) {
            throw new Error("Spec Review analytics strict readback mismatch");
        }
        const persisted = readback.at(-1)!;
        if (serializeRecord(persisted) !== serializeRecord(record)) {
            throw new Error("Spec Review analytics strict readback mismatch");
        }
        return {analyticsPath: path, record: persisted};
    });
}

/**
 * 执行 Spec Review 统计命令
 * @param argv CLI 参数
 * @returns 进程退出码
 */
function dispatch(argv: readonly string[]): number {
    if (argv.length === 4 && argv[0] === "write" && isSpecReviewSkill(argv[1])) {
        process.stdout.write(`${JSON.stringify(writeMetrics(argv[1], argv[2]!, argv[3]!))}\n`);
        return 0;
    }
    throw new Error("Usage: parax-spec-review.ts write <plan|plan-review> <plan.md> <input.json>");
}

if (import.meta.main) {
    try {
        process.exitCode = dispatch(process.argv.slice(2));
    } catch (error) {
        process.stderr.write(`spec-review: ${(error as Error).message}\n`);
        process.exitCode = 1;
    }
}
