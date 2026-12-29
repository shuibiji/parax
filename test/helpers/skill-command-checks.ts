/**
 * @fileoverview 对账 Skill 产物中的命令调用与生产 CLI 参数合同
 */
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";
import {DEFAULT_EXTERNAL_AGENT, type AgentName} from "../../lib/agents/driver";
import {parseAgentArgv} from "../../bin/parax-agent";
import {parseConfigArgv} from "../../bin/parax-config.ts";
import {parseLearningArgv} from "../../bin/parax-learning.ts";
import {parseNextVersionArgv} from "../../bin/parax-next-version.ts";
import {parseReviewLogArgv} from "../../bin/parax-review-log.ts";
import {parseVersionBumpArgv} from "../../bin/parax-version-bump.ts";

/**
 * 用宿主对应的外审目标和会话编号展开文档参数
 * @param args 文档中的外审命令参数
 */
export function agentDocumentArgs(args: readonly string[]) {
    const host = args[args.indexOf("--host") + 1];
    return args.map((arg, index) => {
        const previous = args[index - 1];
        if (previous === "--agent" && isPlaceholder(arg)) {
            return DEFAULT_EXTERNAL_AGENT[host as AgentName] ?? arg;
        }
        if ((previous === "--resume" || previous === "resume") && isPlaceholder(arg)) {
            return "11111111-1111-4111-8111-111111111111";
        }
        return arg;
    });
}

// 完整参数检查直接调用生产解析器
const ARGV_PARSERS: Record<string, (args: readonly string[]) => {ok: boolean; error?: string}> = {
    /**
     * 解析外审入口参数
     * @param args 命令参数
     */
    "parax-agent": (args) => parseAgentArgv(agentDocumentArgs(args)),
    /**
     * 解析 parax-config 参数
     * @param args 命令参数
     * @returns 参数校验结果
     */
    "parax-config": (args) => {
        const values: Record<string, string[]> = {
            get: ["update_check"], "is-set": ["update_check"], reset: ["update_check"],
            set: ["update_check", "true"], review: ["claude", "codex"],
        };
        return parseConfigArgv(args.length === 1 && args[0] === "$@" ? ["list"] : args.flatMap(arg => arg === "$@" ? values[args[0]!] ?? [] : [arg]));
    },
    /**
     * 解析 parax-learning 参数
     * @param args 命令参数
     * @returns 参数校验结果
     */
    "parax-learning": (args) => parseLearningArgv(args.map((value, index) => {
        if (isPlaceholder(value) && args[index - 1] === "--limit") {
            return "1";
        }
        if (isPlaceholder(value) && args[index - 1] === "--type") {
            return "pattern";
        }
        return value;
    })),
    // 工程评审的数组按一组真实的未决项参数展开
    "parax-review-log": (args) => parseReviewLogArgv(args.flatMap((arg) =>
        args[0] === "render-report" && arg === "${ENG_OPEN_ARGS[@]}" ? ["--unresolved", "Open item"] : [arg])),
    /**
     * 解析 parax-version-bump 参数
     * @param args 命令参数
     * @returns 参数校验结果
     */
    "parax-version-bump": (args) => parseVersionBumpArgv(args.map((value, index) => {
        if (isPlaceholder(value) && args[0] === "classify" && args[index - 1] === "--base") {
            return "main";
        }
        if (isPlaceholder(value) && args[0] === "write" && args[index - 1] === "--version") {
            return "1.0.0";
        }
        return value;
    })),
    /**
     * 解析 parax-next-version 参数
     * @param args 命令参数
     * @returns 参数校验结果
     */
    "parax-next-version": (args) => parseNextVersionArgv(args.map((value, index) =>
        args[index - 1] === "--bump" && isPlaceholder(value) ? "patch" : value)),
};

/**
 * 产物中的一处命令调用
 */
interface Invocation {
    file: string;
    line: number;
    cmd: string;
    args: string[];
    inBash: boolean;
    raw: string;
}

/**
 * 判断参数是否为运行时占位符
 * @param token 参数内容
 * @returns 是否为占位符
 */
function isPlaceholder(token: string): boolean {
    return /^[<{$]/.test(token) || token.includes("{{");
}

/**
 * 对一行 shell 样本文本做轻量分词
 *
 * 只处理空白、成对引号和引号外操作符，不执行变量替换、glob 或 heredoc
 * @param line 原始行
 * @returns 分词结果
 */
function tokenizeLine(line: string): string[] {
    const tokens: string[] = [];
    let token = "";
    let quote = "";
    /**
     * 提交当前分词结果
     */
    const push = (): void => {
        if (token) {
            tokens.push(token);
        }
        token = "";
    };
    for (let index = 0; index < line.length; index += 1) {
        const char = line[index]!;
        if (quote) {
            if (char === quote) {
                quote = "";
            } else {
                token += char;
            }
            continue;
        }
        const placeholder = line.slice(index).match(/^<[a-zA-Z0-9_-]+>/)?.[0];
        if (placeholder) {
            token += placeholder;
            index += placeholder.length - 1;
        } else if (char === "'" || char === '"') {
            quote = char;
        } else if (/\s/.test(char)) {
            push();
        } else if ("|;&<>#)".includes(char)) {
            push();
            tokens.push(char);
        } else if (char === "`") {
            push();
            tokens.push("`");
        } else {
            token += char;
        }
    }
    push();
    return tokens;
}

/**
 * 发现生成后的 Skill 和分段文档
 * @param root 仓库根目录
 * @returns 待扫描文件
 */
export function discoverSkillDocs(root: string): string[] {
    const output: string[] = [];
    const skillsDir = join(root, "skills");
    if (!existsSync(skillsDir)) {
        return output;
    }
    for (const directory of readdirSync(skillsDir, {withFileTypes: true})) {
        if (!directory.isDirectory()) {
            continue;
        }
        const main = join(skillsDir, directory.name, "SKILL.md");
        if (existsSync(main)) {
            output.push(main);
        }
        const sections = join(skillsDir, directory.name, "sections");
        if (existsSync(sections)) {
            for (const file of readdirSync(sections).sort()) {
                if (file.endsWith(".md")) {
                    output.push(join(sections, file));
                }
            }
        }
    }
    return output.sort();
}

/**
 * 提取文档中的 Bun 命令调用
 *
 * 只认 `bun <path>/bin/parax-X.ts` 形状，裸文件名视为说明文字
 * @param root 仓库根目录
 * @param files 待扫描文件
 * @returns 命令调用
 */
export function extractInvocations(root: string, files: string[]): Invocation[] {
    const commandPattern = /bin\/(parax-[a-z-]+)\.ts$/;
    const output: Invocation[] = [];
    for (const path of files) {
        let inBash = false;
        const lines = readFileSync(path, "utf8").split("\n");
        for (let i = 0; i < lines.length; i++) {
            const lineIndex = i;
            let line = lines[i]!;
            const trimmed = line.trimStart();
            if (trimmed.startsWith("```")) {
                inBash = inBash ? false : /^```(bash|sh|shell)/.test(trimmed);
                continue;
            }
            while (inBash && line.endsWith("\\") && i + 1 < lines.length) {
                line = line.slice(0, -1) + lines[++i]!;
            }
            // 单独解析管道右侧的 Bun 命令，避免跨行提示词的引号吞掉参数
            const tokens = line.split(/(?=\|\s*(?:\w+=\S+\s+)*bun\s+)/).flatMap(tokenizeLine);
            for (let index = 0; index < tokens.length; index += 1) {
                if (tokens[index] !== "bun" && !tokens[index]!.endsWith("$(bun")) {
                    continue;
                }
                const match = tokens[index + 1]?.match(commandPattern);
                if (!match) {
                    continue;
                }
                const args: string[] = [];
                for (let argIndex = index + 2; argIndex < tokens.length; argIndex += 1) {
                    const token = tokens[argIndex]!;
                    if ("|;&<>#`)".includes(token)) {
                        break;
                    }
                    if (/^\d+$/.test(token) && tokens[argIndex + 1] === ">") {
                        break;
                    }
                    const cleaned = token.replace(/\\+$/, "");
                    if (cleaned) {
                        args.push(cleaned);
                    }
                }
                // 散文里单独介绍宿主前缀时还没有具体命令
                if (!inBash && match[1] === "parax-agent" && args.length === 2 && args[0] === "--host") {
                    continue;
                }
                output.push({
                    file: path.replace(`${root}/`, ""),
                    line: lineIndex + 1,
                    cmd: match[1]!,
                    args,
                    inBash,
                    raw: line.trim(),
                });
            }
        }
    }
    return output;
}

/**
 * 检查全部命令调用合同
 *
 * 无参数的散文提及会跳过，Bash 代码块中的真实调用仍由生产解析器校验
 * @param root 仓库根目录
 * @param files 待扫描文件
 * @returns 失败清单
 */
export function checkCommandContracts(root: string, files: string[]): string[] {
    const failures: string[] = [];
    for (const invocation of extractInvocations(root, files)) {
        if (!existsSync(join(root, "bin", `${invocation.cmd}.ts`))) {
            failures.push(
                `${invocation.file}:${invocation.line} calls missing bin/${invocation.cmd}.ts — ${invocation.raw}`,
            );
            continue;
        }
        const parser = ARGV_PARSERS[invocation.cmd];
        if (!parser) {
            continue;
        }
        if (!invocation.inBash && invocation.args.length === 0) {
            continue;
        }
        const parsed = parser(invocation.args);
        if (!parsed.ok) {
            failures.push(
                `${invocation.file}:${invocation.line} ${invocation.cmd}: ${parsed.error ?? "invalid argv"} — ${invocation.raw}`,
            );
        }
    }
    return failures;
}
