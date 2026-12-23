/**
 * @fileoverview 校验受保护分支并生成项目感知的分支名称
 */

// 默认精确保护的分支名称
export const DEFAULT_PROTECTED_BRANCHES = [
    "main",
    "master",
    "develop",
    "developer",
    "uat",
    "test",
] as const;

// 支持的分支类型
export const BRANCH_TYPES = [
    "feat",
    "fix",
    "refactor",
    "docs",
    "test",
    "chore",
] as const;
export type BranchType = (typeof BRANCH_TYPES)[number];

/**
 * 分支名称建议参数
 */
interface BranchSuggestionOptions {
    type: BranchType;
    slug: string;
    ticket?: string;
    pattern?: string;
}

/**
 * 智能分支名称建议参数
 */
interface SmartBranchSuggestionOptions extends BranchSuggestionOptions {
    observedBranches: readonly string[];
}

/**
 * 智能分支名称建议结果
 */
interface SmartBranchSuggestion {
    name: string;
    pattern: string;
    source: "project" | "fallback";
}

// 分支类型在常见项目中的前缀别名
const BRANCH_TYPE_ALIASES: Record<BranchType, readonly string[]> = {
    feat: ["feat", "feature"],
    fix: ["fix", "bug", "bugfix", "hotfix"],
    refactor: ["refactor"],
    docs: ["docs", "doc"],
    test: ["test", "tests"],
    chore: ["chore"],
};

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
function branchMatchesPattern(branch: string, pattern: string): boolean {
    const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*");
    return new RegExp(`^${escaped}$`).test(branch);
}

/**
 * 执行 Git 命令并保留退出状态
 * @param args Git 参数
 * @param cwd 工作目录
 * @param env 本次 Git 查询的环境
 * @returns 退出码、标准输出和错误输出
 */
export function gitResult(args: string[], cwd: string, env: Readonly<NodeJS.ProcessEnv> = process.env): {exitCode: number; stdout: string; stderr: string} {
    const result = Bun.spawnSync(["git", ...args], {
        cwd,
        env: {
            ...env,
            GIT_TERMINAL_PROMPT: "0",
        },
        stdout: "pipe",
        stderr: "pipe",
        timeout: 20_000,
    });
    return {
        exitCode: result.exitCode,
        stdout: result.stdout.toString().trim(),
        stderr: result.stderr.toString(),
    };
}

/**
 * 查询真实远端的默认分支
 * @param root 仓库根目录
 * @returns 默认分支或空字符串
 */
function remoteDefaultBranch(root: string): string {
    const result = gitResult(["ls-remote", "--symref", "origin", "HEAD"], root);
    if (result.exitCode !== 0) {
        return "";
    }
    return result.stdout.match(/^ref:\s+refs\/heads\/(\S+)\s+HEAD$/m)?.[1] ?? "";
}

/**
 * 从配置、真实远端和本地引用确定默认分支
 * @param root 仓库根目录
 * @param configured 明确配置的分支
 * @returns 默认分支或未知状态
 */
export function detectBase(root: string, configured?: string): string | null {
    if (configured) {
        return configured;
    }
    const remote = remoteDefaultBranch(root);
    if (remote) {
        return remote;
    }
    const symbolic = gitResult(["symbolic-ref", "refs/remotes/origin/HEAD"], root);
    if (symbolic.exitCode === 0 && symbolic.stdout) {
        return symbolic.stdout.replace(/^refs\/remotes\/origin\//, "");
    }
    for (const candidate of ["main", "master"]) {
        if (
            gitResult(["show-ref", "--verify", "--quiet", `refs/remotes/origin/${candidate}`], root).exitCode === 0
            || gitResult(["show-ref", "--verify", "--quiet", `refs/heads/${candidate}`], root).exitCode === 0
        ) {
            return candidate;
        }
    }
    return null;
}

/**
 * 检查分支是否属于受保护范围
 * @param branch 分支名称
 * @param base 基线分支
 * @param patterns 额外受保护名称或模式
 * @returns 是否受保护
 */
export function isProtectedBranch(
    branch: string,
    base: string | null,
    patterns: readonly string[],
): boolean {
    return branch === base || patterns.some((pattern) => branchMatchesPattern(branch, pattern));
}

/**
 * 返回已知保护状态，只有判断依赖未知基线时才返回空值
 * @param name 分支名称
 * @param base 基线分支
 * @param patterns 生效的保护规则
 */
export function protectionStatus(name: string, base: string | null, patterns: readonly string[]): boolean | null {
    if (isProtectedBranch(name, base, patterns)) {
        return true;
    }
    return base === null ? null : false;
}

/**
 * 生成符合给定模式的分支名称
 * @param options 命名参数
 * @returns 分支名称
 */
export function suggestBranchName(options: BranchSuggestionOptions): string {
    const type = branchSegment(options.type);
    const slug = branchSegment(options.slug);
    const ticket = branchSegment(options.ticket ?? "", true);
    if (!slug) {
        throw new Error("branch slug is empty after normalization");
    }
    const pattern = options.pattern ?? (ticket ? "{type}/{ticket}-{slug}" : "{type}/{slug}");
    const template = ticket ? pattern.replaceAll("{ticket}", ticket) : pattern.replace(
        /[/-]*(?:\{ticket\}[/-]*)+/g, (slot: string, offset: number) => {
            if (offset === 0 || offset + slot.length === pattern.length) {
                return "";
            }
            if (slot.includes("/")) {
                return "/";
            }
            return slot.includes("-") ? "-" : "";
        },
    );
    const name = template
        .replaceAll("{type}", type)
        .replaceAll("{slug}", slug)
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
 * 返回没有并列的重复项目习惯
 * @param values 待统计的习惯键
 * @returns 明确占优的习惯键
 */
function dominantConvention(values: readonly string[]): string | undefined {
    const counts = new Map<string, number>();
    for (const value of values) {
        counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    const ranked = [...counts.entries()].sort((left, right) => right[1] - left[1]);
    const winner = ranked[0];
    if (!winner || winner[1] < 2 || ranked[1]?.[1] === winner[1]) {
        return undefined;
    }
    return winner[0];
}

/**
 * 解析已有分支的类型前缀和分隔符
 * @param branch 已有本地或远端分支名称
 * @returns 识别出的类型前缀和分隔符
 */
function observedConvention(branch: string): {
    type: BranchType;
    prefix: string;
    separator: "/" | "-" | "_";
} | null {
    const normalized = branch.replace(/^origin\//, "");
    const match = normalized.match(/^([A-Za-z]+)([\/_-])(.+)$/);
    if (!match) {
        return null;
    }
    const prefix = match[1]!.toLowerCase();
    for (const type of BRANCH_TYPES) {
        if (BRANCH_TYPE_ALIASES[type].includes(prefix)) {
            return {
                type,
                prefix,
                separator: match[2] as "/" | "-" | "_",
            };
        }
    }
    return null;
}

/**
 * 从项目已有分支推断命名习惯并生成建议
 * @param options 命名参数和已有分支
 * @returns 建议名称、采用模式和证据来源
 */
export function suggestSmartBranchName(
    options: SmartBranchSuggestionOptions,
): SmartBranchSuggestion {
    const conventions = [...new Set(options.observedBranches)]
        .map(observedConvention)
        .filter((value): value is NonNullable<typeof value> => value !== null);
    const sameType = conventions.filter(({type}) => type === options.type);
    const exactStyle = dominantConvention(
        sameType.map(({prefix, separator}) => `${prefix}\0${separator}`),
    );
    let prefix = "{type}";
    let separator: "/" | "-" | "_" = "/";
    let source: SmartBranchSuggestion["source"] = "fallback";
    if (exactStyle) {
        [prefix, separator] = exactStyle.split("\0") as [string, "/" | "-" | "_"];
        source = "project";
    } else {
        const sharedSeparator = dominantConvention(
            conventions.map(({separator: value}) => value),
        );
        if (sharedSeparator === "/" || sharedSeparator === "-" || sharedSeparator === "_") {
            separator = sharedSeparator;
            source = "project";
        }
    }
    const ticket = options.ticket ? "{ticket}-" : "";
    const pattern = `${prefix}${separator}${ticket}{slug}`;
    return {
        name: suggestBranchName({...options, pattern}),
        pattern,
        source,
    };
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
    if (result.exitCode === 0 && result.stdout.toString() === `${name}\n`) {
        return {valid: true};
    }
    return {
        valid: false,
        reason: result.stderr.toString().trim() || "invalid Git branch name",
    };
}
