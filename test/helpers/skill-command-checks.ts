/**
 * @fileoverview 命令调用契约对账:skill 散文里写的命令调用,必须是 CLI 真的收的。
 *
 * 关键点是**闭集从生产代码 import,测试侧一份清单都不存**。抄一份就有两个事实源:
 * 生产的 switch 加了一项、测试的表没跟上,守卫立刻开始撒谎。这里 import 的每个
 * 常量在生产侧都是入口闸(dispatch 进门先按它挡),所以它就是运行时契约本身——
 * 不是描述契约的文档。
 *
 * 同理,每个完整 argv 都直接交给生产 dispatch 使用的同一个纯 parser,测试侧不手抄 flag、
 * 参数数量或值域。
 *
 * 已知边界(是取舍,不是遗漏):
 *  - 这是行级轻量分词器,不是 shell parser:不做续行拼接、变量/命令替换、glob、heredoc
 *    或 shell 的完整反斜杠语义。成对单/双引号会保留为一个 token,操作符只在引号外截断。
 *  - 只扫构建产物 SKILL.md 与 sections/*.md,不扫 .tmpl。产物才是代理真正读到的东西;
 *    "产物与 tmpl 同步"由 skill:check 那道断言担着。
 */
import {readdirSync, readFileSync, existsSync} from "node:fs";
import {join} from "node:path";
import {CONFIG_SUBCOMMANDS, parseConfigArgv} from "../../bin/parax-config.ts";
import {CODEX_SUBCOMMANDS, parseCodexArgv} from "../../bin/parax-codex.ts";
import {LEARNING_SUBCOMMANDS, parseLearningArgv} from "../../bin/parax-learning.ts";
import {VERSION_BUMP_SUBCOMMANDS, parseVersionBumpArgv} from "../../bin/parax-version-bump.ts";
import {REVIEW_LOG_SUBCOMMANDS, parseReviewLogArgv} from "../../bin/parax-review-log.ts";
import {QUESTION_PREFERENCE_SUBCOMMANDS, parseQuestionPreferenceArgv} from "../../bin/parax-question-preference.ts";
import {parseNextVersionArgv} from "../../bin/parax-next-version.ts";

/**
 * 命令名 → 它接受的子命令闭集。**值全部是生产代码里的那个常量本身**,不是副本。
 * 不在这张表里的命令(只吃位置参数或无参的那些)不做子命令校验。
 */
export const CLOSED_SETS: Record<string, readonly string[]> = {
    "parax-config": CONFIG_SUBCOMMANDS,
    "parax-codex": CODEX_SUBCOMMANDS,
    "parax-learning": LEARNING_SUBCOMMANDS,
    "parax-version-bump": VERSION_BUMP_SUBCOMMANDS,
    "parax-review-log": REVIEW_LOG_SUBCOMMANDS,
    "parax-question-preference": QUESTION_PREFERENCE_SUBCOMMANDS,
};

const ARGV_PARSERS: Record<string, (args: readonly string[]) => {ok: boolean; error?: string}> = {
    "parax-config": (args) => parseConfigArgv(args, {allowPlaceholders: true}),
    "parax-codex": (args) => parseCodexArgv(args, {allowPlaceholders: true}),
    "parax-learning": (args) => parseLearningArgv(args, {allowPlaceholders: true}),
    "parax-review-log": parseReviewLogArgv,
    "parax-question-preference": parseQuestionPreferenceArgv,
    "parax-version-bump": (args) => parseVersionBumpArgv(args, {allowPlaceholders: true}),
    "parax-next-version": (args) => parseNextVersionArgv(args, {allowPlaceholders: true}),
};

/** 一处命令调用。 */
export interface Invocation {
    /** 仓根相对路径 */
    file: string;
    /** 1 起的行号 */
    line: number;
    /** 命令名,如 parax-config */
    cmd: string;
    /** 命令之后的参数,已剥 Markdown 装饰、已在 shell 操作符处截断 */
    args: string[];
    /** 是否在 ```bash 围栏内 */
    inBash: boolean;
    /** 整行原文,报错时带上,便于直接定位 */
    raw: string;
}

/** 运行时才代入的占位符(`<session_id>` / `${VAR}` / `$VAR` / `{{X}}`)。 */
export function isPlaceholder(tok: string): boolean {
    return /^[<{$]/.test(tok) || tok.includes("{{");
}

/**
 * 一行 shell 样文本的轻量分词:只处理空白、成对引号和引号外操作符。
 * 不做变量/命令替换、glob、heredoc、续行或完整 shell 转义。
 */
function tokenizeLine(line: string): string[] {
    const tokens: string[] = [];
    let token = "";
    let quote = "";
    const push = (): void => {
        if (token) tokens.push(token);
        token = "";
    };
    for (let i = 0; i < line.length; i++) {
        const char = line[i]!;
        if (quote) {
            if (char === quote) quote = "";
            else token += char;
            continue;
        }
        const placeholder = line.slice(i).match(/^<[a-zA-Z0-9_-]+>/)?.[0];
        if (placeholder) {
            token += placeholder;
            i += placeholder.length - 1;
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

/** 要扫的文件:每个 skill 的产物 SKILL.md,加上分段产物 sections/*.md。 */
export function discoverSkillDocs(root: string): string[] {
    const out: string[] = [];
    const skillsDir = join(root, "skills");
    if (!existsSync(skillsDir)) {
        return out;
    }
    for (const d of readdirSync(skillsDir, {withFileTypes: true})) {
        if (!d.isDirectory()) {
            continue;
        }
        const main = join(skillsDir, d.name, "SKILL.md");
        if (existsSync(main)) {
            out.push(main);
        }
        const sec = join(skillsDir, d.name, "sections");
        if (existsSync(sec)) {
            for (const f of readdirSync(sec).sort()) {
                if (f.endsWith(".md")) {
                    out.push(join(sec, f));
                }
            }
        }
    }
    return out.sort();
}

/**
 * 抽出所有命令调用。
 *
 * 只认 `bun <路径>bin/parax-X.ts` 这种真调用形态——要求 `bun ` 前缀,与仓库里已有的
 * basePlaceholderGaps 判法一致。散文里裸提 `bin/parax-X.ts`(讲这个文件是干什么的)
 * 不是调用,不收。
 */
export function extractInvocations(root: string, files: string[]): Invocation[] {
    const commandRe = /bin\/(parax-[a-z-]+)\.ts$/;
    const out: Invocation[] = [];
    for (const p of files) {
        let inBash = false;
        readFileSync(p, "utf8").split("\n").forEach((line, i) => {
            const t = line.trimStart();
            if (t.startsWith("```")) {
                inBash = inBash ? false : /^```(bash|sh|shell)/.test(t);
                return;
            }
            const tokens = tokenizeLine(line);
            for (let j = 0; j < tokens.length; j++) {
                if (tokens[j] !== "bun" && !tokens[j]!.endsWith("$(bun")) continue;
                const match = tokens[j + 1]?.match(commandRe);
                if (!match) continue;
                const args: string[] = [];
                for (let k = j + 2; k < tokens.length; k++) {
                    const tok = tokens[k]!;
                    if ("|;&<>#`)".includes(tok)) break;
                    // `2>/dev/null`:分词后先见到 fd 号,它不是 argv。
                    if (/^\d+$/.test(tok) && tokens[k + 1] === ">") break;
                    const cleaned = tok.replace(/\\+$/, "");
                    if (cleaned) args.push(cleaned);
                }
                out.push({
                    file: p.replace(`${root}/`, ""),
                    line: i + 1,
                    cmd: match[1]!,
                    args,
                    inBash,
                    raw: line.trim(),
                });
            }
        });
    }
    return out;
}

/** 这一轮到底验了多少东西。用来挡"分词器坏掉 → 全部跳过 → 一片假绿"。 */
export interface ContractCoverage {
    invocations: number;
    subcommandsChecked: number;
    argvChecked: number;
}

/** 数一遍实际进入判定的调用数。与 checkCommandContracts 走同一套跳过规则。 */
export function summarizeCoverage(root: string, files: string[]): ContractCoverage {
    const cov: ContractCoverage = {invocations: 0, subcommandsChecked: 0, argvChecked: 0};
    for (const inv of extractInvocations(root, files)) {
        cov.invocations++;
        const sub = inv.args[0];
        if (CLOSED_SETS[inv.cmd] && sub !== undefined && !isPlaceholder(sub)) {
            cov.subcommandsChecked++;
        }
        if (ARGV_PARSERS[inv.cmd] && (inv.inBash || inv.args.length > 0)) {
            cov.argvChecked++;
        }
    }
    return cov;
}

/**
 * 全部契约检查。返回失败清单,不做断言。
 *
 * 无参数的裸调用一律跳过——没有参数就没有可验的东西。唯一例外:在 ```bash 块里,
 * 一个有子命令闭集、且闭集不含空串的命令被裸调用,那是真漏了子命令,判违规。
 */
export function checkCommandContracts(root: string, files: string[]): string[] {
    const failures: string[] = [];
    for (const inv of extractInvocations(root, files)) {
        if (!existsSync(join(root, "bin", `${inv.cmd}.ts`))) {
            failures.push(`${inv.file}:${inv.line} 调了不存在的命令 bin/${inv.cmd}.ts —— ${inv.raw}`);
            continue;
        }
        const parser = ARGV_PARSERS[inv.cmd];
        if (!parser) {
            continue;
        }
        // 散文里只有命令名本身是提及,不是可执行调用;带 argv 的散文示例仍验完整形状。
        if (!inv.inBash && inv.args.length === 0) {
            continue;
        }
        const parsed = parser(inv.args);
        if (!parsed.ok) {
            failures.push(`${inv.file}:${inv.line} ${inv.cmd}: ${parsed.error ?? "argv 不合法"} —— ${inv.raw}`);
        }
    }
    return failures;
}
