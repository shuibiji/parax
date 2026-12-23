#!/usr/bin/env bun
/**
 * @fileoverview 读写并归档项目的 Plan Direction 产物
 */

import {lstatSync, readFileSync} from "node:fs";
import {resolve} from "node:path";
import {newId, refreshFts, utcNow, type PlanDirectionRow} from "../lib/db";
import {readPlanning, writePlanning} from "../lib/artifacts/plan-artifact.ts";
import {assertAbsoluteStateRoot, deriveSlug, paraxStateRoot} from "../lib/config/settings.ts";

const FEATURE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const REPO_ID = /^[^/\r\n\0]+(?:\/[^/\r\n\0]+)+$/;
const ARCHIVE_AGE_MS = 30 * 24 * 60 * 60 * 1000;

type PlanDirectionMode = "SCOPE_EXPANSION" | "SELECTIVE_EXPANSION";
type ScopeDecision = "ACCEPTED" | "DEFERRED" | "SKIPPED";
type ScopeEffort = "S" | "M" | "L";

interface PlanDirectionInput {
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
    branch: string;
    repo: string;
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
 * 按 Markdown 语法核对愿景标题和下一节的边界
 * @param text 愿景正文
 * @param expected 愿景内应出现的标题
 */
function matchesVisionHeadings(text: string, expected: string[]): boolean {
    const headings: string[] = [];
    const next = "## Scope Decisions";
    // 末尾必须渲染出下一节标题，正文里的同名标题无法替代它
    const rendered = Bun.markdown.render(`${text}\n\n${next}`, {
        heading: (title, {level}) => {
            headings.push(`${"#".repeat(level)} ${title}`);
            return "<heading>";
        },
    });
    return rendered.endsWith("<heading>") && JSON.stringify(headings) === JSON.stringify([...expected, next]);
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
        || !matchesVisionHeadings(text, [])
    ) {
        throw new Error(`${label} must be non-empty Markdown without headings`);
    }
    return text;
}

/**
 * 读取普通文件的原始内容
 * @param path 文件路径
 * @param label 错误标签
 * @returns 文件字节
 */
function readBytes(path: string, label: string): Buffer {
    let stats;
    try {
        stats = lstatSync(path);
    } catch {
        throw new Error(`${label} is unreadable: ${path}`);
    }
    if (!stats.isFile()) {
        throw new Error(`${label} must be a regular file: ${path}`);
    }
    return readFileSync(path);
}

/**
 * 解码输入或产物的 UTF-8 正文
 * @param bytes 文件字节
 * @param path 文件路径
 */
function decodeText(bytes: Buffer, path: string): string {
    try {
        return new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    } catch {
        throw new Error(`Plan Direction must be valid UTF-8: ${path}`);
    }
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
function renderPlanDirection(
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
    if (result.exitCode !== 0) {
        throw new Error("cannot resolve current Git branch");
    }
    return result.output || "HEAD";
}

/**
 * 从 origin 地址生成仓库显示名称
 * @returns owner/repo 形式的仓库名称
 */
function repositoryIdentity(): string {
    const result = git(["remote", "get-url", "origin"]);
    if (result.exitCode !== 0 || result.output.length === 0) {
        return `local/${deriveSlug(process.cwd(), false)}`;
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
    if (!REPO_ID.test(repo)) {
        throw new Error("origin repository identity must include owner and repo");
    }
    return repo;
}

/**
 * 定位当前项目
 */
function directionSlug(): string {
    assertAbsoluteStateRoot();
    return deriveSlug(process.cwd(), false);
}

/**
 * 读取并规范语义输入文件
 * @param path 输入 JSON 路径
 * @returns 规范语义输入
 */
function readInput(path: string): PlanDirectionInput {
    const text = decodeText(readBytes(resolve(path), "Plan Direction input"), path);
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
 * 检查顾虑列表的条目格式
 * @param body 列表正文
 * @param label 错误标签
 */
function checkListBody(body: string, label: string): void {
    const lines = body.trim().split("\n");
    if (lines.some((line) => !line.startsWith("- ") || line.length === 2)) {
        throw new Error(`${label} must contain one canonical Markdown list`);
    }
}

/**
 * 提取两个固定标题之间的正文
 * @param content 完整 Markdown
 * @param heading 起始标题
 * @param nextHeading 后续标题或空值
 * @returns 去除首尾空白的正文
 */
function sectionBody(content: string, heading: string, nextHeading: string | null): string {
    const marker = `\n${heading}\n`;
    const start = nextHeading === null ? content.lastIndexOf(marker) : content.indexOf(marker);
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
 * 解析方向正文并核对所属分支和仓库
 * @param row 方向记录
 * @param identity 查询所需的分支和仓库
 */
function readMatchingArtifact(row: PlanDirectionRow, identity?: {branch: string; repo: string}): PlanDirectionArtifact | null {
    const {id: absolute, content} = row;
    const header = /^---\nstatus: ACTIVE\n---\n# Plan Direction: ([^\r\n\0]+)\nGenerated by \/plan-review on (\d{4}-\d{2}-\d{2})\nBranch: ([^\x00-\x20]+) \| Mode: (EXPANSION|SELECTIVE EXPANSION)\nRepo: ([^\r\n\0]+)\n\n/.exec(content);
    if (!header || !REPO_ID.test(header[5]!)) {
        throw new Error(`Plan Direction has an invalid fixed header: ${absolute}`);
    }
    const date = header[2]!;
    if (
        date !== row.direction_date || header[3] !== row.branch
        || new Date(`${date}T00:00:00.000Z`).toISOString().slice(0, 10) !== date
    ) {
        throw new Error(`Plan Direction metadata does not match its record: ${absolute}`);
    }
    if (identity && (header[3] !== identity.branch || header[5] !== identity.repo)) {
        return null;
    }
    if (content.includes("\0") || content.includes("\r") || !content.endsWith("\n") || content.endsWith("\n\n")) {
        throw new Error(`Plan Direction must use LF text without NUL and end with one LF: ${absolute}`);
    }
    const mode = header[4];
    // 愿景示例里可能也有同名标题，实际决定表在愿景之后
    const scopeStart = content.lastIndexOf("\n## Scope Decisions\n");
    const scope = content.slice(scopeStart);
    const headings = [...scope.matchAll(/^#{2,3} .+$/gm)].map((match) => match[0]);
    const expectedHeadings = [
        "## Scope Decisions",
        "## Accepted Scope (added to this plan)",
        "## Deferred to TODOS.md",
        ...(headings.at(-1) === "## Reviewer Concerns" ? ["## Reviewer Concerns"] : []),
    ];
    if (JSON.stringify(headings) !== JSON.stringify(expectedHeadings)) {
        throw new Error(`Plan Direction has invalid section order: ${absolute}`);
    }
    const vision = content.slice(header[0].length, scopeStart);
    const expectedVision = ["## Vision", "### 10x Check", ...(mode === "EXPANSION" ? ["### Platonic Ideal"] : [])];
    if (!vision.startsWith("## Vision\n") || !matchesVisionHeadings(vision, expectedVision)) {
        throw new Error(`Plan Direction vision headings do not match mode: ${absolute}`);
    }
    const tenXEnd = mode === "EXPANSION" ? "### Platonic Ideal" : null;
    if (sectionBody(vision, "### 10x Check", tenXEnd).length === 0) {
        throw new Error(`Plan Direction 10x Check is empty: ${absolute}`);
    }
    if (
        mode === "EXPANSION"
        && sectionBody(vision, "### Platonic Ideal", null).length === 0
    ) {
        throw new Error(`Plan Direction Platonic Ideal is empty: ${absolute}`);
    }
    const tableLines = sectionBody(
        scope,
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
    const expectedAccepted = decisions
        .filter(({decision}) => decision === "ACCEPTED")
        .map(({proposal}) => proposal);
    const expectedDeferred = decisions
        .filter(({decision}) => decision === "DEFERRED")
        .map(({proposal, reasoning}) => `${proposal}: ${reasoning}`);
    if (
        sectionBody(scope, "## Accepted Scope (added to this plan)", "## Deferred to TODOS.md") !== listBody(expectedAccepted)
        || sectionBody(scope, "## Deferred to TODOS.md", headings.at(-1) === "## Reviewer Concerns" ? "## Reviewer Concerns" : null) !== listBody(expectedDeferred)
    ) {
        throw new Error(`Plan Direction scope lists do not match decisions: ${absolute}`);
    }
    if (headings.at(-1) === "## Reviewer Concerns") {
        checkListBody(sectionBody(scope, "## Reviewer Concerns", null), "Reviewer Concerns");
    }
    return {
        path: absolute,
        content,
        date,
        branch: header[3]!,
        repo: header[5]!,
    };
}

/**
 * 列出活动方向，日期相同时按修改时间和功能代号排序
 * @param branch 限定分支，归档扫描时省略
 */
function activeDirections(branch?: string) {
    return readPlanning(paraxStateRoot(), directionSlug(), (db, projectId) => db.query<PlanDirectionRow, string[]>(`
        SELECT * FROM parax_plan_directions WHERE project_id = ? AND status = 'active'
        ${branch ? "AND branch = ?" : ""}
        ORDER BY direction_date DESC, updated_at DESC, feature_slug DESC`).all(projectId, ...branch ? [branch] : [])) ?? [];
}

/**
 * 读取最近三份方向的编号，包含归档记录
 * @param slug 项目代号
 */
export function listRecentPlanDirections(slug: string): string[] {
    return readPlanning(paraxStateRoot(), slug, (db, projectId) => db.query<{id: string}, [string]>(`
        SELECT id FROM parax_plan_directions WHERE project_id = ?
        ORDER BY updated_at DESC, rowid DESC LIMIT 3`).all(projectId).map(({id}) => id)) ?? [];
}

/**
 * 读取指定方向
 * @param id 方向主键
 * @param activeOnly 归档时只接受活动方向
 */
function readArtifact(id: string, activeOnly = false): PlanDirectionArtifact {
    const row = readPlanning(paraxStateRoot(), directionSlug(), (db, projectId) => db.query<PlanDirectionRow, [string, string]>(`
        SELECT * FROM parax_plan_directions WHERE project_id = ? AND id = ?`).get(projectId, id));
    if (!row) {
        throw new Error(`Unknown Plan Direction: ${id}`);
    }
    if (activeOnly && row.status !== "active") {
        throw new Error("archive target must be an active Plan Direction");
    }
    return readMatchingArtifact(row)!;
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
 * @returns 方向编号
 */
function writeDirection(inputPath: string): string {
    const input = readInput(inputPath);
    const date = planDirectionDate(new Date());
    const branch = currentBranch();
    const repo = repositoryIdentity();
    const content = renderPlanDirection(input, {date, branch, repo});
    return writePlanning(paraxStateRoot(), directionSlug(), (db, projectId, user) => {
        const prior = db.query<PlanDirectionRow, string[]>(`SELECT * FROM parax_plan_directions WHERE project_id = ?
            AND status = 'active' AND direction_date = ? AND feature_slug = ?`)
            .get(projectId, date, input.featureSlug);
        if (prior?.content === content) {
            return prior.id;
        }
        const id = prior?.id ?? newId();
        const now = utcNow();
        if (prior) {
            db.run(`UPDATE parax_plan_directions SET feature_name = ?, mode = ?, branch = ?, content = ?, updated_by = ?,
                updated_at = ? WHERE project_id = ? AND id = ?`, [input.featureName, input.mode, branch, content, user, now, projectId, id]);
        } else {
            db.run(`INSERT INTO parax_plan_directions (id, created_by, created_at, updated_by, updated_at,
                project_id, feature_name, feature_slug, mode, branch, direction_date, content)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [id, user, now, user, now, projectId, input.featureName, input.featureSlug, input.mode, branch, date, content]);
        }
        refreshFts(db, {project_id: projectId, source_table: "parax_plan_directions", source_id: id, title: input.featureName, content, tags: branch});
        return id;
    });
}

/**
 * 查找当前仓库和分支最新的活动方向
 */
function latestDirection(): string {
    const branch = currentBranch();
    const rows = activeDirections(branch);
    if (!rows.length) {
        return "none";
    }
    const identity = {branch, repo: repositoryIdentity()};
    return rows.find((row) => readMatchingArtifact(row, identity))?.id ?? "none";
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
    if (Date.parse(planDirectionDate(now)) - Date.parse(artifact.date) > ARCHIVE_AGE_MS) {
        reasons.push("older_than_30_days");
    }
    if (artifact.branch === "HEAD" || artifact.branch === activeBranch) {
        return reasons;
    }
    const ref = branchReference(artifact.branch);
    if (ref === null) {
        reasons.push("branch_deleted");
    } else if (
        artifact.branch !== process.env.BASE_BRANCH
        && artifact.branch !== "main" && artifact.branch !== "master"
        && `refs/remotes/origin/${artifact.branch}` !== git(["symbolic-ref", "refs/remotes/origin/HEAD"]).output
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
    const paths = activeDirections();
    if (paths.length === 0) {
        return [];
    }
    const repo = repositoryIdentity();
    const branch = currentBranch();
    const now = new Date();
    return paths.map((row) => readMatchingArtifact(row)!)
        .filter((artifact) => artifact.repo === repo)
        .map((artifact) => ({path: artifact.path, reasons: archiveReasons(artifact, now, branch)}))
        .filter(({reasons}) => reasons.length > 0);
}

/**
 * 归档已获批准且仍满足归档条件的活动方向
 * @param id 方向主键
 */
function archiveDirection(id: string): string {
    const artifact = readArtifact(id, true);
    if (artifact.repo !== repositoryIdentity() || archiveReasons(artifact, new Date(), currentBranch()).length === 0) {
        throw new Error("Plan Direction is not an archive candidate");
    }
    return writePlanning(paraxStateRoot(), directionSlug(), (db, projectId, user) => {
        const now = utcNow();
        const result = db.run(`UPDATE parax_plan_directions SET status = 'archived', updated_by = ?, updated_at = ?, archived_at = ?
            WHERE project_id = ? AND id = ? AND branch = ? AND status = 'active'`,
            [user, now, now, projectId, id, artifact.branch]);
        if (!result.changes) {
            throw new Error("Plan Direction is not an archive candidate");
        }
        return id;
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
        "Usage: parax-plan-direction.ts <write <input.json> | latest | read <direction-id> | archive-candidates | archive <direction-id>>",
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
