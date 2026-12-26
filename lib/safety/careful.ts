/**
 * @fileoverview 按完整 Bash 命令判定 Careful 风险和具体原因
 */
import {spawnSync} from "node:child_process";

import {deriveSlug, readProjectCarefulPatterns, readUserConfig} from "../config/settings.ts";

// Careful 命令判定结果
export const CAREFUL_VERDICT = {
    PASS: "PASS",
    MEDIUM: "MEDIUM",
    HIGH: "HIGH",
} as const;

type CarefulVerdict = (typeof CAREFUL_VERDICT)[keyof typeof CAREFUL_VERDICT];

// 单个生成目录目标及完整清理命令
const CLEANUP_TARGET = "(?:[^\\s;&|#()`<>]*/)?(?:node_modules|\\.next|dist|__pycache__|\\.cache|build|\\.turbo|coverage)";
const SAFE_CLEANUP = new RegExp(`^\\s*rm\\s+(?:-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)\\s+${CLEANUP_TARGET}(?:\\s+${CLEANUP_TARGET})*\\s*$`);

// 强推选项只匹配当前命令中的参数
const FORCE_PUSH = /\bgit[ \t]+push(?=[ \t]).*[ \t](?:-(?:fu?|uf)\b|--force|\+\S)/;

// 按顺序检查普通危险命令
const MEDIUM_RULES: readonly [RegExp, string][] = [
    [/\bdrop\s+(?:table|database)\b/i, "Destructive: SQL DROP permanently deletes database objects."],
    [/\btruncate\b/i, "Destructive: SQL TRUNCATE deletes all rows from a table."],
    [FORCE_PUSH, "Destructive: git force-push rewrites remote history."],
    [/\bgit\s+reset\s+--hard\b/, "Destructive: git reset --hard discards uncommitted changes."],
    [/\bgit\s+(?:checkout(?:\s+--)?|restore)\s+\.(?=\s|[;&|]|$)/, "Destructive: discards uncommitted changes in the working tree."],
    [/\bkubectl\s+delete\b/, "Destructive: kubectl delete removes cluster resources."],
    [/\bdocker\s+(?:rm\s+(?:(?:-fv?|-vf)\b|--force(?:=(?:1|true))?(?=\s|[;&|<>]|$))|system\s+prune\b)/, "Destructive: Docker force-remove or prune deletes containers, images or caches."],
];

/**
 * 按命令边界分行，保留引号、命令替换和重定向里的分隔符
 * @param command 完整 Bash 命令
 * @param unquote 检查强推参数时去掉外层引号
 */
function commandLines(command: string, unquote: boolean): string {
    return command.replace(/\\.|"(?:[^"\\]|\\.)*"|'[^']*'|\$\([^)]*\)|[<>]&|&>>?|>\||>>?|<|[;&|]/g,
        (part) => {
            if (part === ";" || part === "&" || part === "|") {
                return "\n";
            }
            // 删除选项可以紧挨重定向，目标文件名也可能以短横线开头
            if (!unquote && /^[<>&]/.test(part)) {
                return " > ";
            }
            return unquote ? part.replace(/^(["'])(.*)\1$/, "$2") : part.replaceAll("\n", " ");
        });
}

/**
 * 读取本地 Git 引用，缺少上下文时返回空值
 * @param cwd 命令工作目录
 * @param args Git 查询参数
 */
function gitOutput(cwd: string, args: readonly string[]): string {
    const result = spawnSync("git", ["-C", cwd, ...args], {encoding: "utf8"});
    return result.status === 0 ? result.stdout.trim() : "";
}

/**
 * 提取递归删除的目标，选项结束符之后的参数都按目标处理
 * @param args 删除命令的参数
 */
function recursiveTargets(args: string[]): string[] | null {
    const targets: string[] = [];
    let recursive = false;
    let optionsEnded = false;
    for (let index = 0; index < args.length; index += 1) {
        const token = args[index]!;
        if (!optionsEnded && token === "--") {
            optionsEnded = true;
        } else if (!optionsEnded && token.startsWith("-")) {
            recursive ||= /^(?:-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)$/.test(token);
        } else if (/^(?:\d*>>?|<)$/.test(token)) {
            index += 1;
        } else if (!/^(?:\d*>|<)/.test(token) && token !== "&") {
            targets.push(token);
        }
    }
    return recursive ? targets : null;
}

/**
 * 识别固定简单命令中的灾难性操作
 * @param command 完整 Bash 命令
 * @param cwd 命令工作目录
 */
function highRisk(command: string, cwd: string): string | null {
    if (/[;|\n]|&&/.test(command)) {
        return null;
    }
    // 合并重定向可紧贴删除目标，引号内的同名文本仍是文件名
    const simple = command.replace(/\\.|"(?:[^"\\]|\\.)*"|'[^']*'|&>>?[ \t]*(?:"(?:[^"\\]|\\.)*"|'[^']*'|\\.|[^\s"'\\&])+/g,
        (part) => part.startsWith("&") ? " " : part);
    const tokens = simple.trim().split(/\s+/).map((token) => token.replace(/^(["'])(.*)\1$/, "$2"));
    let rmStart: 0 | 1 | 2 = 0;
    if (tokens[0] === "rm") {
        rmStart = 1;
    } else if (tokens[0] === "sudo" && tokens[1] === "rm") {
        rmStart = 2;
    }
    if (rmStart) {
        const targets = recursiveTargets(tokens.slice(rmStart));
        const roots = ["/", "//", "/*", "~", "~/", "$HOME", "$HOME/", "${HOME}", "${HOME}/"];
        if (targets?.length && targets.every((target) => roots.includes(target))) {
            return "HIGH: recursive delete of / or the whole home directory is blocked.";
        }
    }
    if (tokens[0] !== "git" || tokens[1] !== "push") {
        return null;
    }
    const args = tokens.slice(2);
    const explicitForce = args.some((arg) => arg === "--force" || /^-(?:fu?|uf)$/.test(arg));
    if (!explicitForce && !args.some((arg) => arg.startsWith("+"))) {
        return null;
    }
    let defaultBranch = gitOutput(cwd, ["symbolic-ref", "refs/remotes/origin/HEAD"])
        .replace(/^refs\/remotes\/origin\//, "");
    if (!defaultBranch) {
        for (const branch of ["main", "master"]) {
            if (gitOutput(cwd, ["show-ref", "--verify", `refs/remotes/origin/${branch}`])) {
                defaultBranch = branch;
                break;
            }
        }
    }
    if (!defaultBranch) {
        return null;
    }
    const refs = args.filter((arg) => !arg.startsWith("-"));
    const targetsDefault = refs.slice(1).some((arg) => (explicitForce || arg.startsWith("+"))
        && arg.replace(/^\+/, "").split(":").at(-1)?.replace(/^refs\/heads\//, "") === defaultBranch);
    const bareDefault = args.length > 0 && args.every((arg) => arg === "-f" || arg === "--force")
        && gitOutput(cwd, ["branch", "--show-current"]) === defaultBranch;
    return targetsDefault || bareDefault
        ? `HIGH: force-push to the default branch (${defaultBranch}) is blocked.`
        : null;
}

/**
 * 返回规则原文中首个有效匹配
 * @param command 完整 Bash 命令
 * @param text 规则原文
 */
function patternReason(command: string, text: string): string | null {
    for (const pattern of text.split(/\r?\n/)) {
        if (!pattern.trim() || pattern.startsWith("#")) {
            continue;
        }
        const result = spawnSync("grep", ["-E", "--", pattern], {input: command, encoding: "utf8"});
        if (result.error) {
            throw result.error;
        }
        if (result.status === 0) {
            return `Project rule matched: ${pattern}`;
        }
        if (result.status !== 1 && result.status !== 2) {
            throw new Error(`pattern matcher failed: ${result.stderr.trim() || result.status}`);
        }
    }
    return null;
}

/**
 * 按全局和当前项目的顺序匹配附加规则
 * @param command 完整 Bash 命令
 * @param cwd 命令工作目录
 */
function additiveReason(command: string, cwd: string): string | null {
    const global = patternReason(command, readUserConfig()?.careful_patterns ?? "");
    if (global) {
        return global;
    }
    let slug: string;
    try {
        slug = deriveSlug(cwd, false);
    } catch {
        return null;
    }
    if (slug === "unknown" || /^\.+$/.test(slug)) {
        return null;
    }
    return patternReason(command, readProjectCarefulPatterns(slug));
}

/**
 * 检查完整命令并返回权限等级及原因
 * @param command Bash 命令或空值
 * @param cwd 命令工作目录
 */
export function checkCareful(command: string | null, cwd = process.cwd()): {verdict: CarefulVerdict; reason: string; checkFailed?: true} {
    if (!command?.trim()) {
        return {verdict: CAREFUL_VERDICT.PASS, reason: ""};
    }
    try {
        if (/\$\{IFS\}|\$IFS\b|\$\([^)]*base64\s+(?:-d|--decode)[^)]*\)|base64\s+(?:-d|--decode)[^|]*\|\s*(?:sh|bash)\b/.test(command)) {
            return {verdict: CAREFUL_VERDICT.MEDIUM, reason: "Shell obfuscation detected: IFS expansion or base64-to-shell."};
        }
        const high = highRisk(command, cwd);
        if (high) {
            return {verdict: CAREFUL_VERDICT.HIGH, reason: high};
        }
        if (!command.includes("\n") && SAFE_CLEANUP.test(command)) {
            return {verdict: CAREFUL_VERDICT.PASS, reason: ""};
        }
        // 跳过行尾注释，保留引号和转义字符里的井号
        const commandText = command.replace(/\\.|"(?:[^"\\]|\\.)*"|'[^']*'|(^|[ \t;&|])#[^\n]*/gm,
            (part, separator) => separator ?? part).replace(/\\\r?\n/g, "");
        for (const match of commandText.matchAll(/\brm["']?[ \t]+/g)) {
            // 从 rm 的参数开始扫描，避免外层引号遮住内层命令的结束位置
            const tail = commandText.slice(match.index + match[0].length);
            const args = commandLines(tail, false).split("\n", 1)[0]!;
            const tokens = args.match(/(?:"(?:[^"\\]|\\.)*"|'[^']*'|\$\([^)]*\)|\S)+/g) ?? [];
            if (recursiveTargets(tokens.map(token => token.replace(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g, "$1$2")))) {
                return {verdict: CAREFUL_VERDICT.MEDIUM, reason: "Destructive: recursive delete permanently removes files."};
            }
        }
        for (const [pattern, reason] of MEDIUM_RULES) {
            const text = pattern === FORCE_PUSH ? commandLines(commandText, true) : command;
            if (pattern.test(text)) {
                return {verdict: CAREFUL_VERDICT.MEDIUM, reason};
            }
        }
        const reason = additiveReason(command, cwd);
        return {verdict: reason ? CAREFUL_VERDICT.MEDIUM : CAREFUL_VERDICT.PASS, reason: reason ?? ""};
    } catch (error) {
        return {
            verdict: CAREFUL_VERDICT.MEDIUM,
            checkFailed: true,
            reason: `Safety checks could not complete: ${(error as Error).message}`,
        };
    }
}
