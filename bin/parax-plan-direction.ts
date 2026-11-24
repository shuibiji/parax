#!/usr/bin/env bun
/**
 * @fileoverview 读写并归档项目的 Plan Direction 产物
 */

import {
    existsSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    renameSync,
} from "node:fs";
import {basename, dirname, join, resolve} from "node:path";

import {withFileLock, writeFileAtomic} from "../lib/file-transaction.ts";
import {paraxStateRoot} from "../lib/project-settings.ts";
import {deriveSlug} from "./parax-slug.ts";

const ARTIFACT_BASENAME = /^(\d{4}-\d{2}-\d{2})-([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;
const FEATURE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const INTERNAL_TEMP = /^\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*\.md\.[1-9]\d*\.[0-9a-f-]{36}\.tmp$/i;
const MAX_INPUT_BYTES = 1024 * 1024;
const MAX_ARTIFACT_BYTES = 4 * 1024 * 1024;
const ARCHIVE_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export type PlanDirectionMode = "SCOPE_EXPANSION" | "SELECTIVE_EXPANSION";
export type ScopeDecision = "ACCEPTED" | "DEFERRED" | "SKIPPED";
export type ScopeEffort = "S" | "M" | "L";

export interface PlanDirectionInput {
    featureName: string;
    featureSlug: string;
    mode: PlanDirectionMode;
    vision: {
        tenXCheck: string;
        platonicIdeal: string | null;
    };
    scopeDecisions: Array<{
        proposal: string;
        effort: ScopeEffort;
        decision: ScopeDecision;
        reasoning: string;
    }>;
    reviewerConcerns: string[];
}

interface PlanDirectionArtifact {
    path: string;
    content: string;
    date: string;
    featureSlug: string;
    branch: string;
    repo: string;
    mode: "EXPANSION" | "SELECTIVE EXPANSION";
}

interface ArchiveCandidate {
    path: string;
    reasons: Array<"older_than_30_days" | "branch_merged" | "branch_deleted">;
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
 * @param expected 允许的字段名
 * @param label 错误标签
 */
function assertExactFields(
    value: Record<string, unknown>,
    expected: readonly string[],
    label: string,
): void {
    const actual = Object.keys(value);
    if (actual.length !== expected.length || actual.some((key) => !expected.includes(key))) {
        throw new Error(`${label} fields must be exactly: ${expected.join(", ")}`);
    }
}

/**
 * 规范单行语义文本
 * @param value 待检查值
 * @param label 错误标签
 * @returns 去除首尾空白的文本
 */
function semanticLine(value: unknown, label: string): string {
    if (typeof value !== "string") {
        throw new Error(`${label} must be a string`);
    }
    const text = value.trim();
    if (text.length === 0 || text.includes("\n") || text.includes("\r") || text.includes("\0")) {
        throw new Error(`${label} must be one non-empty line`);
    }
    return text;
}

/**
 * 规范允许换行的语义正文
 * @param value 待检查值
 * @param label 错误标签
 * @returns 去除首尾空白的正文
 */
function semanticBody(value: unknown, label: string): string {
    if (typeof value !== "string") {
        throw new Error(`${label} must be a string`);
    }
    const text = value.trim();
    if (
        text.length === 0
        || text.includes("\r")
        || text.includes("\0")
        || /^#{1,6}\s/m.test(text)
    ) {
        throw new Error(`${label} must be non-empty Markdown without headings`);
    }
    return text;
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
 * 解析并校验 Plan Direction 语义输入
 * @param value 原始 JSON 值
 * @returns 规范语义输入
 */
export function parsePlanDirectionInput(value: unknown): PlanDirectionInput {
    if (!isRecord(value)) {
        throw new Error("Plan Direction input must be one JSON object");
    }
    assertExactFields(
        value,
        ["featureName", "featureSlug", "mode", "vision", "scopeDecisions", "reviewerConcerns"],
        "Plan Direction input",
    );
    const featureName = semanticLine(value["featureName"], "featureName");
    const featureSlug = semanticLine(value["featureSlug"], "featureSlug");
    if (!FEATURE_SLUG.test(featureSlug)) {
        throw new Error("featureSlug must use lowercase kebab-case");
    }
    const mode = value["mode"];
    if (mode !== "SCOPE_EXPANSION" && mode !== "SELECTIVE_EXPANSION") {
        throw new Error("mode must be SCOPE_EXPANSION or SELECTIVE_EXPANSION");
    }
    const vision = value["vision"];
    if (!isRecord(vision)) {
        throw new Error("vision must be one JSON object");
    }
    assertExactFields(vision, ["tenXCheck", "platonicIdeal"], "vision");
    const tenXCheck = semanticBody(vision["tenXCheck"], "vision.tenXCheck");
    let platonicIdeal: string | null;
    if (mode === "SCOPE_EXPANSION") {
        platonicIdeal = semanticBody(vision["platonicIdeal"], "vision.platonicIdeal");
    } else {
        if (vision["platonicIdeal"] !== null) {
            throw new Error("SELECTIVE_EXPANSION requires a null platonicIdeal");
        }
        platonicIdeal = null;
    }
    if (!Array.isArray(value["scopeDecisions"])) {
        throw new Error("scopeDecisions must be an array");
    }
    const scopeDecisions: PlanDirectionInput["scopeDecisions"] = value["scopeDecisions"].map((item, index) => {
        if (!isRecord(item)) {
            throw new Error(`scopeDecisions[${index}] must be one JSON object`);
        }
        assertExactFields(
            item,
            ["proposal", "effort", "decision", "reasoning"],
            `scopeDecisions[${index}]`,
        );
        const effort = item["effort"];
        if (effort !== "S" && effort !== "M" && effort !== "L") {
            throw new Error(`scopeDecisions[${index}].effort must be S, M, or L`);
        }
        const decision = item["decision"];
        if (decision !== "ACCEPTED" && decision !== "DEFERRED" && decision !== "SKIPPED") {
            throw new Error(
                `scopeDecisions[${index}].decision must be ACCEPTED, DEFERRED, or SKIPPED`,
            );
        }
        return {
            proposal: semanticLine(item["proposal"], `scopeDecisions[${index}].proposal`),
            effort,
            decision,
            reasoning: semanticLine(item["reasoning"], `scopeDecisions[${index}].reasoning`),
        };
    });
    if (!Array.isArray(value["reviewerConcerns"])) {
        throw new Error("reviewerConcerns must be an array");
    }
    const reviewerConcerns = value["reviewerConcerns"].map((item, index) =>
        semanticLine(item, `reviewerConcerns[${index}]`)
    );
    return {
        featureName,
        featureSlug,
        mode,
        vision: {tenXCheck, platonicIdeal},
        scopeDecisions,
        reviewerConcerns,
    };
}

/**
 * 转义 Markdown 表格单元格
 * @param value 原始文本
 * @returns 不会拆分表格列的文本
 */
function tableCell(value: string): string {
    return value.replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
}

/**
 * 生成列表正文
 * @param items 列表项
 * @returns 至少包含一行的 Markdown 列表
 */
function listBody(items: readonly string[]): string {
    return items.length > 0 ? items.map((item) => `- ${item}`).join("\n") : "- None";
}

/**
 * 渲染固定 Plan Direction Markdown
 * @param input 规范语义输入
 * @param context TypeScript 生成的仓库上下文
 * @returns 规范 Markdown
 */
export function renderPlanDirection(
    input: PlanDirectionInput,
    context: {date: string; branch: string; repo: string},
): string {
    const mode = input.mode === "SCOPE_EXPANSION" ? "EXPANSION" : "SELECTIVE EXPANSION";
    const lines = [
        "---",
        "status: ACTIVE",
        "---",
        `# Plan Direction: ${input.featureName}`,
        `Generated by /plan-review on ${context.date}`,
        `Branch: ${context.branch} | Mode: ${mode}`,
        `Repo: ${context.repo}`,
        "",
        "## Vision",
        "",
        "### 10x Check",
        input.vision.tenXCheck,
        "",
    ];
    if (input.vision.platonicIdeal !== null) {
        lines.push("### Platonic Ideal", input.vision.platonicIdeal, "");
    }
    lines.push(
        "## Scope Decisions",
        "",
        "| # | Proposal | Effort | Decision | Reasoning |",
        "|---|----------|--------|----------|-----------|",
    );
    input.scopeDecisions.forEach((decision, index) => {
        lines.push(
            `| ${index + 1} | ${tableCell(decision.proposal)} | ${decision.effort} | ${decision.decision} | ${tableCell(decision.reasoning)} |`,
        );
    });
    lines.push(
        "",
        "## Accepted Scope (added to this plan)",
        listBody(input.scopeDecisions
            .filter(({decision}) => decision === "ACCEPTED")
            .map(({proposal}) => proposal)),
        "",
        "## Deferred to TODOS.md",
        listBody(input.scopeDecisions
            .filter(({decision}) => decision === "DEFERRED")
            .map(({proposal, reasoning}) => `${proposal}: ${reasoning}`)),
    );
    if (input.reviewerConcerns.length > 0) {
        lines.push("", "## Reviewer Concerns", listBody(input.reviewerConcerns));
    }
    return `${lines.join("\n")}\n`;
}

/**
 * 执行 Git 命令并返回去除首尾空白的输出
 * @param args Git 参数
 * @returns 退出码和标准输出
 */
function git(args: readonly string[]): {exitCode: number; output: string} {
    const result = Bun.spawnSync(["git", ...args], {
        stdout: "pipe",
        stderr: "pipe",
    });
    return {exitCode: result.exitCode, output: result.stdout.toString().trim()};
}

/**
 * 读取当前分支全名
 * @returns 当前分支名
 */
function currentBranch(): string {
    const result = git(["branch", "--show-current"]);
    if (result.exitCode !== 0 || result.output.length === 0) {
        throw new Error("cannot resolve current Git branch");
    }
    return semanticLine(result.output, "Git branch");
}

/**
 * 从 origin 地址生成仓库显示名称
 * @returns owner/repo 形式的仓库名称
 */
function repositoryIdentity(): string {
    const result = git(["remote", "get-url", "origin"]);
    if (result.exitCode !== 0 || result.output.length === 0) {
        throw new Error("cannot resolve origin repository identity");
    }
    const remote = result.output.replace(/\.git$/, "");
    let path = "";
    try {
        const url = new URL(remote);
        path = url.pathname;
    } catch {
        const scp = /^(?:[^/@]+@)?[^/:]+:(.+)$/.exec(remote);
        path = scp?.[1] ?? "";
    }
    const repo = path.replace(/^\/+|\/+$/g, "");
    if (repo.split("/").filter(Boolean).length < 2 || /[\r\n\0]/.test(repo)) {
        throw new Error("origin repository identity must include owner and repo");
    }
    return repo;
}

/**
 * 返回当前项目的 Plan Direction 目录
 * @returns 规范绝对路径
 */
function directionDirectory(): string {
    return join(paraxStateRoot(), "projects", deriveSlug(), "plan-directions");
}

/**
 * 返回 Plan Direction 目录族锁目标
 * @returns 锁定目标
 */
function directionLockTarget(): string {
    return join(directionDirectory(), ".plan-directions");
}

/**
 * 读取并规范语义输入文件
 * @param path 输入 JSON 路径
 * @returns 规范语义输入
 */
function readInput(path: string): PlanDirectionInput {
    const text = readStrictText(resolve(path), "Plan Direction input", MAX_INPUT_BYTES);
    let value: unknown;
    try {
        value = JSON.parse(text) as unknown;
    } catch {
        throw new Error("Plan Direction input must be valid JSON");
    }
    return parsePlanDirectionInput(value);
}

/**
 * 反解 Markdown 表格单元格
 * @param value 已转义文本
 * @returns 原始语义文本
 */
function decodeTableCell(value: string): string {
    let decoded = "";
    for (let index = 0; index < value.length; index++) {
        const character = value[index]!;
        if (character === "\\" && index + 1 < value.length) {
            decoded += value[index + 1]!;
            index++;
        } else {
            decoded += character;
        }
    }
    return decoded;
}

/**
 * 解析固定 Markdown 列表
 * @param body 列表正文
 * @param label 错误标签
 * @returns 列表语义
 */
function parseListBody(body: string, label: string): string[] {
    const lines = body.trim().split("\n");
    if (lines.length === 1 && lines[0] === "- None") {
        return [];
    }
    if (lines.some((line) => !line.startsWith("- ") || line.length === 2)) {
        throw new Error(`${label} must contain one canonical Markdown list`);
    }
    return lines.map((line) => line.slice(2));
}

/**
 * 提取两个固定标题之间的正文
 * @param content 完整 Markdown
 * @param heading 起始标题
 * @param nextHeading 后续标题或空值
 * @returns 去除首尾空白的正文
 */
function sectionBody(content: string, heading: string, nextHeading: string | null): string {
    const marker = `${heading}\n`;
    const start = content.indexOf(marker);
    if (start < 0) {
        throw new Error(`Plan Direction is missing ${heading}`);
    }
    const bodyStart = start + marker.length;
    const end = nextHeading === null ? content.length : content.indexOf(`\n${nextHeading}\n`, bodyStart);
    if (end < 0) {
        throw new Error(`Plan Direction is missing ${nextHeading}`);
    }
    return content.slice(bodyStart, end).trim();
}

/**
 * 解析并严格校验 Plan Direction 文件
 * @param path 产物路径
 * @returns 产物元数据和正文
 */
function readArtifact(path: string): PlanDirectionArtifact {
    const absolute = resolve(path);
    const directory = directionDirectory();
    if (dirname(absolute) !== directory && dirname(absolute) !== join(directory, "archive")) {
        throw new Error(`Plan Direction is outside the project state directory: ${absolute}`);
    }
    const name = basename(absolute);
    const nameMatch = ARTIFACT_BASENAME.exec(name);
    if (!nameMatch) {
        throw new Error(`invalid Plan Direction filename: ${name}`);
    }
    const content = readStrictText(absolute, "Plan Direction", MAX_ARTIFACT_BYTES);
    if (!content.endsWith("\n") || content.endsWith("\n\n")) {
        throw new Error(`Plan Direction must end with one LF: ${absolute}`);
    }
    const header = /^---\nstatus: ACTIVE\n---\n# Plan Direction: ([^\n]+)\nGenerated by \/plan-review on (\d{4}-\d{2}-\d{2})\nBranch: ([^\n]+) \| Mode: (EXPANSION|SELECTIVE EXPANSION)\nRepo: ([^\n]+)\n\n/.exec(content);
    if (!header) {
        throw new Error(`Plan Direction has an invalid fixed header: ${absolute}`);
    }
    const date = header[2]!;
    if (
        date !== nameMatch[1]
        || new Date(`${date}T00:00:00.000Z`).toISOString().slice(0, 10) !== date
    ) {
        throw new Error(`Plan Direction date does not match its filename: ${absolute}`);
    }
    const mode = header[4] as PlanDirectionArtifact["mode"];
    const headings = [...content.matchAll(/^## .+$/gm)].map((match) => match[0]);
    const expectedHeadings = [
        "## Vision",
        "## Scope Decisions",
        "## Accepted Scope (added to this plan)",
        "## Deferred to TODOS.md",
        ...(headings.at(-1) === "## Reviewer Concerns" ? ["## Reviewer Concerns"] : []),
    ];
    if (JSON.stringify(headings) !== JSON.stringify(expectedHeadings)) {
        throw new Error(`Plan Direction has invalid section order: ${absolute}`);
    }
    const subheadings = [...content.matchAll(/^### .+$/gm)].map((match) => match[0]);
    const expectedSubheadings = mode === "EXPANSION"
        ? ["### 10x Check", "### Platonic Ideal"]
        : ["### 10x Check"];
    if (JSON.stringify(subheadings) !== JSON.stringify(expectedSubheadings)) {
        throw new Error(`Plan Direction vision headings do not match mode: ${absolute}`);
    }
    const tenXEnd = mode === "EXPANSION" ? "### Platonic Ideal" : "## Scope Decisions";
    if (sectionBody(content, "### 10x Check", tenXEnd).length === 0) {
        throw new Error(`Plan Direction 10x Check is empty: ${absolute}`);
    }
    if (
        mode === "EXPANSION"
        && sectionBody(content, "### Platonic Ideal", "## Scope Decisions").length === 0
    ) {
        throw new Error(`Plan Direction Platonic Ideal is empty: ${absolute}`);
    }
    const tableLines = sectionBody(
        content,
        "## Scope Decisions",
        "## Accepted Scope (added to this plan)",
    ).split("\n");
    if (
        tableLines[0] !== "| # | Proposal | Effort | Decision | Reasoning |"
        || tableLines[1] !== "|---|----------|--------|----------|-----------|"
    ) {
        throw new Error(`Plan Direction has an invalid Scope Decisions table: ${absolute}`);
    }
    const decisions = tableLines.slice(2).map((line, index) => {
        const match = /^\| (\d+) \| (.*) \| ([SML]) \| (ACCEPTED|DEFERRED|SKIPPED) \| (.*) \|$/.exec(line);
        if (!match || Number(match[1]) !== index + 1 || match[2]!.length === 0 || match[5]!.length === 0) {
            throw new Error(`Plan Direction has an invalid scope row ${index + 1}: ${absolute}`);
        }
        return {
            proposal: decodeTableCell(match[2]!),
            decision: match[4] as ScopeDecision,
            reasoning: decodeTableCell(match[5]!),
        };
    });
    const accepted = parseListBody(
        sectionBody(content, "## Accepted Scope (added to this plan)", "## Deferred to TODOS.md"),
        "Accepted Scope",
    );
    const deferred = parseListBody(
        sectionBody(
            content,
            "## Deferred to TODOS.md",
            headings.at(-1) === "## Reviewer Concerns" ? "## Reviewer Concerns" : null,
        ),
        "Deferred Scope",
    );
    const expectedAccepted = decisions
        .filter(({decision}) => decision === "ACCEPTED")
        .map(({proposal}) => proposal);
    const expectedDeferred = decisions
        .filter(({decision}) => decision === "DEFERRED")
        .map(({proposal, reasoning}) => `${proposal}: ${reasoning}`);
    if (
        JSON.stringify(accepted) !== JSON.stringify(expectedAccepted)
        || JSON.stringify(deferred) !== JSON.stringify(expectedDeferred)
    ) {
        throw new Error(`Plan Direction scope lists do not match decisions: ${absolute}`);
    }
    if (
        headings.at(-1) === "## Reviewer Concerns"
        && parseListBody(sectionBody(content, "## Reviewer Concerns", null), "Reviewer Concerns").length === 0
    ) {
        throw new Error(`Plan Direction Reviewer Concerns is empty: ${absolute}`);
    }
    return {
        path: absolute,
        content,
        date,
        featureSlug: nameMatch[2]!,
        branch: header[3]!,
        repo: header[5]!,
        mode,
    };
}

/**
 * 列出活动目录中的规范 Plan Direction 路径
 * @returns 按文件名排序的绝对路径
 */
function artifactPaths(): string[] {
    const directory = directionDirectory();
    if (!existsSync(directory)) {
        return [];
    }
    if (!lstatSync(directory).isDirectory()) {
        throw new Error(`Plan Direction path must be a directory: ${directory}`);
    }
    const paths: string[] = [];
    for (const entry of readdirSync(directory).sort()) {
        if (entry === "archive" || entry === ".plan-directions.lock" || INTERNAL_TEMP.test(entry)) {
            continue;
        }
        if (!entry.endsWith(".md")) {
            continue;
        }
        if (!ARTIFACT_BASENAME.test(entry)) {
            throw new Error(`invalid Plan Direction filename: ${entry}`);
        }
        const path = join(directory, entry);
        if (!lstatSync(path).isFile()) {
            throw new Error(`Plan Direction must be a regular file: ${path}`);
        }
        paths.push(path);
    }
    return paths;
}

/**
 * 生成 Plan Direction 使用的本地日期
 * @param value 当前时间
 * @returns YYYY-MM-DD 日期
 */
function planDirectionDate(value: Date): string {
    return [
        String(value.getFullYear()).padStart(4, "0"),
        String(value.getMonth() + 1).padStart(2, "0"),
        String(value.getDate()).padStart(2, "0"),
    ].join("-");
}

/**
 * 写入当天同名 Plan Direction
 * @param inputPath 语义输入路径
 * @returns 正式产物路径
 */
function writeDirection(inputPath: string): string {
    const input = readInput(inputPath);
    const date = planDirectionDate(new Date());
    const branch = currentBranch();
    const repo = repositoryIdentity();
    const content = renderPlanDirection(input, {date, branch, repo});
    const path = join(directionDirectory(), `${date}-${input.featureSlug}.md`);
    return withFileLock(directionLockTarget(), "Plan Direction write", () => {
        mkdirSync(dirname(path), {recursive: true});
        if (existsSync(path) && readStrictText(path, "Plan Direction", MAX_ARTIFACT_BYTES) === content) {
            readArtifact(path);
            return path;
        }
        writeFileAtomic(path, content, 0o600);
        if (readArtifact(path).content !== content) {
            throw new Error("Plan Direction strict readback mismatch");
        }
        return path;
    });
}

/**
 * 查找当前仓库和分支最新的 Plan Direction
 * @returns 正式产物路径或 none
 */
function latestDirection(): string {
    const paths = artifactPaths();
    if (paths.length === 0) {
        return "none";
    }
    const branch = currentBranch();
    const repo = repositoryIdentity();
    const matching = paths
        .map((path) => readArtifact(path))
        .filter((artifact) => artifact.branch === branch && artifact.repo === repo)
        .sort((left, right) => {
            const byDate = left.date.localeCompare(right.date);
            if (byDate !== 0) {
                return byDate;
            }
            const leftTime = lstatSync(left.path).mtimeMs;
            const rightTime = lstatSync(right.path).mtimeMs;
            return leftTime === rightTime
                ? basename(left.path).localeCompare(basename(right.path))
                : leftTime - rightTime;
        });
    return matching.at(-1)?.path ?? "none";
}

/**
 * 查找分支的本地或远端引用
 * @param branch 原始分支名
 * @returns 可解析引用或空值
 */
function branchReference(branch: string): string | null {
    for (const ref of [`refs/heads/${branch}`, `refs/remotes/origin/${branch}`]) {
        if (git(["show-ref", "--verify", "--quiet", ref]).exitCode === 0) {
            return ref;
        }
    }
    return null;
}

/**
 * 计算单个 Plan Direction 的归档理由
 * @param artifact 严格产物
 * @param now 当前时间
 * @param activeBranch 当前分支
 * @returns 当前成立的归档理由
 */
function archiveReasons(
    artifact: PlanDirectionArtifact,
    now: Date,
    activeBranch: string,
): ArchiveCandidate["reasons"] {
    const reasons: ArchiveCandidate["reasons"] = [];
    const generated = Date.parse(`${artifact.date}T00:00:00.000Z`);
    if (now.getTime() - generated > ARCHIVE_AGE_MS) {
        reasons.push("older_than_30_days");
    }
    const ref = branchReference(artifact.branch);
    if (ref === null) {
        reasons.push("branch_deleted");
    } else if (
        artifact.branch !== activeBranch
        && git(["merge-base", "--is-ancestor", ref, "HEAD"]).exitCode === 0
    ) {
        reasons.push("branch_merged");
    }
    return reasons;
}

/**
 * 列出当前仓库可以归档的 Plan Direction
 * @returns 带明确理由的候选项
 */
function archiveCandidates(): ArchiveCandidate[] {
    const repo = repositoryIdentity();
    const branch = currentBranch();
    return withFileLock(directionLockTarget(), "Plan Direction archive scan", () =>
        artifactPaths()
            .map((path) => readArtifact(path))
            .filter((artifact) => artifact.repo === repo)
            .map((artifact) => ({
                path: artifact.path,
                reasons: archiveReasons(artifact, new Date(), branch),
            }))
            .filter(({reasons}) => reasons.length > 0)
    );
}

/**
 * 归档一份已经符合候选条件的 Plan Direction
 * @param rawPath 用户批准的候选路径
 * @returns 归档后的路径
 */
function archiveDirection(rawPath: string): string {
    const path = resolve(rawPath);
    return withFileLock(directionLockTarget(), "Plan Direction archive", () => {
        const directory = directionDirectory();
        if (dirname(path) !== directory) {
            throw new Error("archive target must be an active Plan Direction");
        }
        readArtifact(path);
        const candidate = archiveCandidates().find((item) => item.path === path);
        if (!candidate) {
            throw new Error("Plan Direction is not an archive candidate");
        }
        const archiveDir = join(directory, "archive");
        const target = join(archiveDir, basename(path));
        if (existsSync(target)) {
            throw new Error(`Plan Direction archive already exists: ${target}`);
        }
        mkdirSync(archiveDir, {recursive: true});
        renameSync(path, target);
        readArtifact(target);
        if (existsSync(path)) {
            throw new Error("Plan Direction archive source still exists");
        }
        return target;
    });
}

/**
 * 执行 Plan Direction 子命令
 * @param argv CLI 参数
 * @returns 进程退出码
 */
function dispatch(argv: readonly string[]): number {
    const [command = "", argument = "", ...extra] = argv;
    if (extra.length > 0) {
        throw new Error("unexpected Plan Direction arguments");
    }
    if (command === "write" && argument.length > 0) {
        process.stdout.write(`PLAN_DIRECTION=${writeDirection(argument)}\n`);
        return 0;
    }
    if (command === "latest" && argument.length === 0) {
        process.stdout.write(`PLAN_DIRECTION=${latestDirection()}\n`);
        return 0;
    }
    if (command === "read" && argument.length > 0) {
        process.stdout.write(readArtifact(argument).content);
        return 0;
    }
    if (command === "archive-candidates" && argument.length === 0) {
        process.stdout.write(`${JSON.stringify(archiveCandidates())}\n`);
        return 0;
    }
    if (command === "archive" && argument.length > 0) {
        process.stdout.write(`PLAN_DIRECTION_ARCHIVED=${archiveDirection(argument)}\n`);
        return 0;
    }
    throw new Error(
        "Usage: parax-plan-direction.ts <write <input.json> | latest | read <direction.md> | archive-candidates | archive <direction.md>>",
    );
}

if (import.meta.main) {
    try {
        process.exitCode = dispatch(process.argv.slice(2));
    } catch (error) {
        process.stderr.write(`plan-direction: ${(error as Error).message}\n`);
        process.exitCode = 1;
    }
}
