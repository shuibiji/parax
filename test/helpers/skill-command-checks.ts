/**
 * @fileoverview 命令调用契约对账:skill 散文里写的命令调用,必须是 CLI 真的收的。
 *
 * 关键点是**闭集从生产代码 import,测试侧一份清单都不存**。抄一份就有两个事实源:
 * 生产的 switch 加了一项、测试的表没跟上,守卫立刻开始撒谎。这里 import 的每个
 * 常量在生产侧都是入口闸(dispatch 进门先按它挡),所以它就是运行时契约本身——
 * 不是描述契约的文档。
 *
 * 同理,config 的 key 与 value 不自己判,直接调生产导出的 isKnownKey / validateSet;
 * codex 的推理档位直接比生产的 REASONING_EFFORTS。
 *
 * 已知边界(是取舍,不是遗漏):
 *  - 不做 shell 续行拼接。实测本仓库 skills/ 下 `bun ...parax-*.ts` 结尾带反斜杠的
 *    续行为 0 处。将来真出现,这里会报一次假红——假红是响的、会被立刻修,不是静默漏过。
 *  - 不验各命令的完整 argv 语义(learning search 的 --limit/--type、codex resume 的
 *    会话 id、version-bump 的 flags 等)。那些校验逻辑内联在 dispatch 里、与 I/O 混着,
 *    抽成纯函数是一次独立的生产重构,不该混进这批测试提交。本批只覆盖:子命令闭集、
 *    config 键值、codex 推理档位——这三样生产侧已经有可直接 import 的判据。
 *  - 只扫构建产物 SKILL.md 与 sections/*.md,不扫 .tmpl。产物才是代理真正读到的东西;
 *    "产物与 tmpl 同步"由 skill:check 那道断言担着。
 */
import {readdirSync, readFileSync, existsSync} from "node:fs";
import {join} from "node:path";
import {CONFIG_SUBCOMMANDS, isKnownKey, validateSet} from "../../bin/parax-config.ts";
import {CODEX_SUBCOMMANDS, REASONING_EFFORTS} from "../../bin/parax-codex.ts";
import {LEARNING_SUBCOMMANDS} from "../../bin/parax-learning.ts";
import {VERSION_BUMP_SUBCOMMANDS} from "../../bin/parax-version-bump.ts";
import {REVIEW_LOG_SUBCOMMANDS} from "../../bin/parax-review-log.ts";
import {QUESTION_PREFERENCE_SUBCOMMANDS} from "../../bin/parax-question-preference.ts";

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

/** 在此处及其之后的都不是命令参数,而是重定向/管道/注释。 */
function isShellOperator(tok: string): boolean {
    return /^(\||;|&|#|<|>|\d?>|\d?>>|&&|\|\|)/.test(tok);
}

/** 运行时才代入的占位符,静态验不了(`<session_id>` / `${VAR}` / `$VAR` / `{{X}}`)。 */
export function isPlaceholder(tok: string): boolean {
    return /^[<{$]/.test(tok) || tok.includes("{{");
}

/** 剥掉行首装饰与转义反斜杠、成对引号。闭合反引号的截断在调用处做,不在这里。 */
function clean(tok: string): string {
    return tok
        .replace(/\\+$/, "")
        .replace(/^[`'"]+|['"\\]+$/g, "");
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
    // 参数组在 shell 操作符处截住,不能贪婪吃到行尾:同一行写两条命令时(`a; b`),
    // 贪婪会把第二条整个吞成第一条的参数,第二条就再也抽不到了。
    const re = /\bbun\s+\S*bin\/(parax-[a-z-]+)\.ts((?:[ \t]+[^\s|;&<>]+)*)/g;
    const out: Invocation[] = [];
    for (const p of files) {
        let inBash = false;
        readFileSync(p, "utf8").split("\n").forEach((line, i) => {
            const t = line.trimStart();
            if (t.startsWith("```")) {
                inBash = inBash ? false : /^```(bash|sh|shell)/.test(t);
                return;
            }
            re.lastIndex = 0;
            let m: RegExpExecArray | null;
            while ((m = re.exec(line)) !== null) {
                const args: string[] = [];
                for (const rawTok of (m[2] ?? "").trim().split(/\s+/).filter(Boolean)) {
                    if (isShellOperator(rawTok)) {
                        break;
                    }
                    // 行内代码 `bun … get codex_reviews`. —— 命令在闭合反引号处就结束了,
                    // 后面是散文。不在这里截断,句号和后半句会被当成参数。
                    const closeAt = rawTok.indexOf("`", rawTok.startsWith("`") ? 1 : 0);
                    const tok = clean(closeAt >= 0 ? rawTok.slice(0, closeAt) : rawTok);
                    // 上面的字符类在 `>` 处断开,`2>/dev/null` 会只剩下 fd 号 "2"。
                    // 它不是参数,丢掉——否则 `codex run review 2>/dev/null` 会把 "2"
                    // 当成推理档位报假红。裸数字本身也从来不是这些命令的合法参数。
                    if (tok && !/^\d+$/.test(tok)) {
                        args.push(tok);
                    }
                    if (closeAt >= 0) {
                        break;
                    }
                }
                out.push({
                    file: p.replace(`${root}/`, ""),
                    line: i + 1,
                    cmd: m[1]!,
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
    configArgsChecked: number;
    effortsChecked: number;
}

/** 数一遍实际进入判定的调用数。与 checkCommandContracts 走同一套跳过规则。 */
export function summarizeCoverage(root: string, files: string[]): ContractCoverage {
    const cov: ContractCoverage = {
        invocations: 0, subcommandsChecked: 0, configArgsChecked: 0, effortsChecked: 0,
    };
    for (const inv of extractInvocations(root, files)) {
        cov.invocations++;
        const closed = CLOSED_SETS[inv.cmd];
        const sub = inv.args[0];
        if (!closed || sub === undefined || isPlaceholder(sub)) {
            continue;
        }
        cov.subcommandsChecked++;
        const key = inv.args[1];
        if (inv.cmd === "parax-config" && key !== undefined && !isPlaceholder(key)) {
            cov.configArgsChecked++;
        }
        const effort = inv.args[2];
        if (inv.cmd === "parax-codex" && sub === "run" && effort !== undefined && !isPlaceholder(effort)) {
            cov.effortsChecked++;
        }
    }
    return cov;
}

/** config 调用的键值校验,判据全部来自生产导出。 */
function checkConfigArgs(inv: Invocation): string[] {
    const [sub, key, value] = inv.args;
    if (key === undefined || isPlaceholder(key)) {
        return []; // 占位符运行时才代入,静态无从判
    }
    if (sub === "get" || sub === "is-set") {
        return isKnownKey(key)
            ? []
            : [`${inv.file}:${inv.line} config ${sub}:未知 key "${key}" —— ${inv.raw}`];
    }
    if (sub === "set") {
        if (value === undefined || isPlaceholder(value)) {
            return [];
        }
        const err = validateSet(key, value);
        return err ? [`${inv.file}:${inv.line} config set:${err} —— ${inv.raw}`] : [];
    }
    return [];
}

/** codex run 的推理档位校验(第三个位置参数),判据来自生产的 REASONING_EFFORTS。 */
function checkCodexArgs(inv: Invocation): string[] {
    // 形态是 run <mode> <effort>。mode 生产侧不校验(原样接收),这里也不发明契约。
    if (inv.args[0] !== "run") {
        return [];
    }
    const effort = inv.args[2];
    if (effort === undefined || isPlaceholder(effort)) {
        return [];
    }
    return REASONING_EFFORTS.includes(effort)
        ? []
        : [`${inv.file}:${inv.line} codex run:推理档位 "${effort}" 不在生产闭集内` +
           `(${REASONING_EFFORTS.join(" | ")}) —— ${inv.raw}`];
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
        const closed = CLOSED_SETS[inv.cmd];
        if (!closed) {
            continue; // 只吃位置参数或无参的命令,本批不验其语义
        }
        const sub = inv.args[0];
        if (sub === undefined) {
            if (inv.inBash && !closed.includes("")) {
                failures.push(
                    `${inv.file}:${inv.line} bash 块里裸调用 ${inv.cmd},但它必须带子命令` +
                    `(${closed.join(" | ")}) —— ${inv.raw}`,
                );
            }
            continue; // 散文里的裸提及:无参数可验
        }
        if (isPlaceholder(sub)) {
            continue;
        }
        if (!closed.includes(sub)) {
            failures.push(
                `${inv.file}:${inv.line} ${inv.cmd}:子命令 "${sub}" CLI 不收` +
                `(只收 ${closed.join(" | ")}) —— ${inv.raw}`,
            );
            continue;
        }
        if (inv.cmd === "parax-config") {
            failures.push(...checkConfigArgs(inv));
        } else if (inv.cmd === "parax-codex") {
            failures.push(...checkCodexArgs(inv));
        }
    }
    return failures;
}
