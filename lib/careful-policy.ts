/**
 * @fileoverview 按完整 Bash 命令判定 Careful 风险和具体原因
 */
import {readFileSync} from "node:fs";
import {homedir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

import {deriveSlug} from "../bin/parax-slug.ts";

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

// 按顺序检查普通危险命令
const MEDIUM_RULES: readonly [RegExp, string][] = [
    [/\brm\s+(?:(?:-[a-zA-Z]+|--[a-z-]+)\s+)*(?:-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)(?=\s|$)/, "Destructive: recursive delete permanently removes files."],
    [/\bdrop\s+(?:table|database)\b/i, "Destructive: SQL DROP permanently deletes database objects."],
    [/\btruncate\b/i, "Destructive: SQL TRUNCATE deletes all rows from a table."],
    [/\bgit\s+push(?=\s)[\s\S]*(?:\s-f\b|--force|\s\+\S)/, "Destructive: git force-push rewrites remote history."],
    [/\bgit\s+reset\s+--hard\b/, "Destructive: git reset --hard discards uncommitted changes."],
    [/\bgit\s+(?:checkout|restore)\s+\.(?=\s|[;&|]|$)/, "Destructive: discards uncommitted changes in the working tree."],
    [/\bkubectl\s+delete\b/, "Destructive: kubectl delete removes cluster resources."],
    [/\bdocker\s+(?:rm\s+-f\b|system\s+prune\b)/, "Destructive: Docker force-remove or prune deletes containers, images or caches."],
];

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
 * 识别固定简单命令中的灾难性操作
 * @param command 完整 Bash 命令
 * @param cwd 命令工作目录
 */
function highRisk(command: string, cwd: string): string | null {
    if (/[;|\n]|&&/.test(command)) {
        return null;
    }
    const tokens = command.trim().split(/\s+/).map((token) => token.replace(/^(["'])(.*)\1$/, "$2"));
    const rmStart = tokens[0] === "rm" ? 1 : tokens[0] === "sudo" && tokens[1] === "rm" ? 2 : 0;
    if (rmStart && tokens.some((token) => /^(?:-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)$/.test(token))) {
        const targets: string[] = [];
        let optionsEnded = false;
        for (let index = rmStart; index < tokens.length; index += 1) {
            const token = tokens[index]!;
            if (token === "--" && !optionsEnded) {
                optionsEnded = true;
            } else if (/^(?:\d*>>?|<)$/.test(token)) {
                index += 1;
            } else if ((optionsEnded || !token.startsWith("-")) && !/^(?:\d*>|<)/.test(token) && token !== "&") {
                targets.push(token);
            }
        }
        const roots = ["/", "//", "/*", "~", "~/", "$HOME", "$HOME/", "${HOME}", "${HOME}/"];
        if (targets.length > 0 && targets.every((target) => roots.includes(target))) {
            return "HIGH: recursive delete of / or the whole home directory is blocked.";
        }
    }
    if (tokens[0] !== "git" || tokens[1] !== "push") {
        return null;
    }
    const args = tokens.slice(2);
    const explicitForce = args.some((arg) => arg === "-f" || arg === "--force");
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
        && arg.replace(/^\+/, "").split(":").at(-1) === defaultBranch);
    const bareDefault = args.length > 0 && args.every((arg) => arg === "-f" || arg === "--force")
        && gitOutput(cwd, ["branch", "--show-current"]) === defaultBranch;
    return targetsDefault || bareDefault
        ? `HIGH: force-push to the default branch (${defaultBranch}) is blocked.`
        : null;
}

/**
 * 读取一份规则文件并返回首个有效匹配
 * @param command 完整 Bash 命令
 * @param file 规则文件路径
 */
function patternReason(command: string, file: string): string | null {
    let text: string;
    try {
        text = readFileSync(file, "utf8");
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return null;
        }
        throw error;
    }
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
    const stateRoot = process.env.PARAX_STATE_ROOT ?? join(process.env.HOME ?? homedir(), ".parax");
    const global = patternReason(command, join(stateRoot, "careful-patterns.txt"));
    if (global) {
        return global;
    }
    let slug: string;
    try {
        slug = deriveSlug(cwd);
    } catch {
        return null;
    }
    if (slug === "unknown" || /^\.+$/.test(slug)) {
        return null;
    }
    return patternReason(command, join(stateRoot, "projects", slug, "careful-patterns.txt"));
}

/**
 * 检查完整命令并返回权限等级及原因
 * @param command Bash 命令或空值
 * @param cwd 命令工作目录
 */
export function checkCareful(command: string | null, cwd = process.cwd()): {verdict: CarefulVerdict; reason: string} {
    if (!command?.trim()) {
        return {verdict: CAREFUL_VERDICT.PASS, reason: ""};
    }
    try {
        if (/\$\{IFS\}|\$IFS|\$\([^)]*base64\s+(?:-d|--decode)[^)]*\)|base64\s+(?:-d|--decode)[^|]*\|\s*(?:sh|bash)\b/.test(command)) {
            return {verdict: CAREFUL_VERDICT.MEDIUM, reason: "Shell obfuscation detected: IFS expansion or base64-to-shell."};
        }
        const high = highRisk(command, cwd);
        if (high) {
            return {verdict: CAREFUL_VERDICT.HIGH, reason: high};
        }
        if (!command.includes("\n") && SAFE_CLEANUP.test(command)) {
            return {verdict: CAREFUL_VERDICT.PASS, reason: ""};
        }
        for (const [pattern, reason] of MEDIUM_RULES) {
            if (pattern.test(command)) {
                return {verdict: CAREFUL_VERDICT.MEDIUM, reason};
            }
        }
        const reason = additiveReason(command, cwd);
        return {verdict: reason ? CAREFUL_VERDICT.MEDIUM : CAREFUL_VERDICT.PASS, reason: reason ?? ""};
    } catch (error) {
        return {
            verdict: CAREFUL_VERDICT.MEDIUM,
            reason: `Safety checks could not complete: ${(error as Error).message}`,
        };
    }
}
