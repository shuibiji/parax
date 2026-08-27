/**
 * @fileoverview 校验受保护分支和分支命名建议
 */

// 支持的分支类型
export const BRANCH_TYPES = ["feat","fix","refactor","docs","test","chore"] as const;
export type BranchType = (typeof BRANCH_TYPES)[number];

/**
 * 分支名称建议参数
 */
export interface BranchSuggestionOptions {
    type: BranchType;
    slug: string;
    ticket?: string;
    user?: string;
    pattern?: string;
}

/**
 * 将文本转换为安全分支片段
 * @param value 原始文本
 * @param preserveCase 是否保留大小写
 * @returns 安全分支片段
 */
function branchSegment(value: string, preserveCase = false): string {
    const source = preserveCase ? value : value.toLowerCase();
    return source
        .trim()
        .replace(/[^A-Za-z0-9._-]+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^[-.]+|[-.]+$/g, "");
}

/**
 * 检查分支是否匹配完整模式
 * @param branch 分支名称
 * @param pattern 分支模式
 * @returns 是否匹配
 */
export function branchMatchesPattern(branch: string, pattern: string): boolean {
    const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*");
    return new RegExp(`^${escaped}$`).test(branch);
}

/**
 * 检查分支是否属于受保护范围
 * @param branch 分支名称
 * @param base 基线分支
 * @param patterns 额外受保护模式
 * @returns 是否受保护
 */
export function isProtectedBranch(
    branch: string,
    base: string,
    patterns: readonly string[],
): boolean {
    return branch === base || patterns.some((pattern) => branchMatchesPattern(branch, pattern));
}

/**
 * 生成符合项目约定的分支建议
 * @param options 命名参数
 * @returns 分支名称
 */
export function suggestBranchName(options: BranchSuggestionOptions): string {
    const type = branchSegment(options.type);
    const slug = branchSegment(options.slug);
    const ticket = branchSegment(options.ticket ?? "", true);
    const user = branchSegment(options.user ?? "");
    if (!slug) {
        throw new Error("branch slug is empty after normalization");
    }
    const pattern = options.pattern ?? (ticket ? "{type}/{ticket}-{slug}" : "{type}/{slug}");
    const name = pattern
        .replaceAll("{type}", type)
        .replaceAll("{ticket}", ticket)
        .replaceAll("{slug}", slug)
        .replaceAll("{user}", user)
        .replace(/\/{2,}/g, "/")
        .replace(/-{2,}/g, "-")
        .replace(/(?:\/|-)+$/g, "");
    const validation = validateBranchName(name);
    if (!validation.valid) {
        throw new Error(`generated branch name is invalid: ${name}`);
    }
    return name;
}

/**
 * 使用 Git 规则校验完整分支名称
 * @param name 分支名称
 * @returns 校验状态和可选原因
 */
export function validateBranchName(name: string): {valid: true} | {valid: false; reason: string} {
    const result = Bun.spawnSync(["git", "check-ref-format", "--branch", name], {
        stdout: "pipe",
        stderr: "pipe",
    });
    if (result.exitCode === 0) {
        return {valid: true};
    }
    return {
        valid: false,
        reason: result.stderr.toString().trim() || "invalid Git branch name",
    };
}
