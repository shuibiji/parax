/**
 * @fileoverview 给真跑代理造一次性的样例仓库。
 *
 * 关键约束(与 gstack 不同的地方):parax 的 STOP 指针写的是
 * `${CLAUDE_PLUGIN_ROOT}/skills/<技能>/sections/<段>.md` —— 绝对路径。
 * gstack 的指针是相对的 `sections/<段>.md`,所以它把 SKILL.md 拷到临时目录任意位置
 * 都能解析;parax 不行。样例目录因此必须**镜像仓库布局**:
 *
 *     <样例根>/skills/<技能>/SKILL.md
 *     <样例根>/skills/<技能>/sections/*.md
 *     <样例根>/<其余样例文件>
 *
 * 然后把 CLAUDE_PLUGIN_ROOT 指向 <样例根>,指针就落在样例里,碰不到用户的真实安装。
 *
 * 为什么不直接让代理读工作树里的真 skill:那样代理有可能写到仓库里去,
 * 而且拿不到"这次跑用的是哪一版"的确定性。拷贝一份是隔离,也是可重放。
 */
import {cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {spawnSync} from "node:child_process";
import {countTools, EvalCollector, type EvalTier} from "./eval-store.ts";

export interface SkillFixture {
    /** 样例根,同时是 CLAUDE_PLUGIN_ROOT 与子进程 cwd */
    root: string;
    /** 被测 skill 的 SKILL.md 绝对路径,提示词里钉死它 */
    skillPath: string;
    /** 分段目录绝对路径;该 skill 没分段则为 null */
    sectionsDir: string | null;
    /**
     * 真代理转录的落点。**在样例根之外**,所以 cleanup 不删它 —— 用例失败后还查得到。
     *
     * 为什么必须在外面:此前所有付费用例都把 logDir 放在 `fx.root/.e2e-logs`,
     * 而 finally 里的 cleanup 会把整个样例根删掉。于是失败现场随之蒸发,
     * 想知道代理到底做了什么只能再烧一次钱重跑 —— autoplan 串跑首航($2.87)
     * 就是这么白花的。
     */
    logDir: string;
    /** 用例 finally 调用；只删除本函数创建的随机临时根。转录目录不删。 */
    cleanup(): void;
}

/**
 * 拷一份 skill(骨架 + 分段)进临时目录,再摆上样例文件,并 git init。
 *
 * git init 是必需的:ship / review 这类流程一上来就跑 git 命令,不是仓库会走到
 * 完全不同的分支上去,测的就不是想测的那条路。
 */
export function setupSkillFixture(opts: {
    repoRoot: string;
    skillName: string;
    /** 被测流程显式会 Read 的其他 skill；只复制这些，不把整个插件塞进样例。 */
    extraSkills?: string[];
    /** 流程会执行的仓库运行时资产，如 bin、lib；按需显式复制。 */
    runtimePaths?: string[];
    /** 相对路径 → 文件内容 */
    fixtures?: Record<string, string>;
    tmpPrefix?: string;
}): SkillFixture {
    const root = mkdtempSync(join(tmpdir(), opts.tmpPrefix ?? `parax-e2e-${opts.skillName}-`));

    const copySkill = (name: string): string => {
        const srcSkill = join(opts.repoRoot, "skills", name, "SKILL.md");
        if (!existsSync(srcSkill)) {
            throw new Error(`样例造不出来:${srcSkill} 不在盘上(先跑 bun run build)`);
        }
        const dstSkillDir = join(root, "skills", name);
        cpSync(join(opts.repoRoot, "skills", name), dstSkillDir, {recursive: true});
        return dstSkillDir;
    };

    const dstSkillDir = copySkill(opts.skillName);
    for (const extra of new Set(opts.extraSkills ?? [])) {
        if (extra !== opts.skillName) { copySkill(extra); }
    }
    const sectionsDir = existsSync(join(dstSkillDir, "sections")) ? join(dstSkillDir, "sections") : null;
    for (const rel of new Set(opts.runtimePaths ?? [])) {
        const source = join(opts.repoRoot, rel);
        if (!existsSync(source)) { throw new Error(`样例运行时资产不存在:${source}`); }
        cpSync(source, join(root, rel), {recursive: true});
    }

    for (const [rel, content] of Object.entries(opts.fixtures ?? {})) {
        const p = join(root, rel);
        mkdirSync(dirname(p), {recursive: true});
        writeFileSync(p, content);
    }

    const git = (...args: string[]): void => {
        spawnSync("git", args, {cwd: root, stdio: "pipe", timeout: 10_000});
    };
    git("init", "-b", "main");
    git("config", "user.email", "e2e@parax.test");
    git("config", "user.name", "parax e2e");
    git("add", ".");
    git("commit", "-m", "fixture");

    // 转录目录与样例根同级、名字带同一个随机后缀,好把日志对回是哪一次跑。
    const logDir = `${root}-logs`;
    mkdirSync(logDir, {recursive: true});

    return {
        root,
        skillPath: join(dstSkillDir, "SKILL.md"),
        sectionsDir,
        logDir,
        cleanup: () => rmSync(root, {recursive: true, force: true}),
    };
}

export type EvalsTier = "gate" | "periodic";

/**
 * 真跑用例的统一开关。没有 PARAX_EVALS 时默认跳过；指定 tier 时只跑该档，
 * PARAX_EVALS_ALL=1 则两档都跑。分档依据是首航实测后的耗时/外部依赖，不是名字猜测。
 */
export function evalsEnabled(tier?: EvalsTier): boolean {
    if (!process.env["PARAX_EVALS"]) { return false; }
    if (!tier || process.env["PARAX_EVALS_ALL"] === "1") { return true; }
    const selected = process.env["PARAX_EVALS_TIER"];
    return selected ? selected === tier : tier === "gate";
}

/**
 * 跑真代理用哪个模型。可用 PARAX_EVALS_MODEL 覆盖。
 *
 * 默认值必须是**当前订阅真能调的**模型。写死一个没权限的模型时,失败形状是
 * `exitReason: "error_api"` 加一句 403,而断言只报「期望 success 得到 error_api」——
 * 看不出是模型没权限。真原因在 `<logDir>/<testName>-failure.json` 的
 * `result` 字段里(`api_error_status: 403`),不在测试输出里。
 */
export function evalsModel(): string {
    return process.env["PARAX_EVALS_MODEL"] ?? "claude-opus-5";
}

// ─── 结果留痕 ───────────────────────────────────────────────────────────────
//
// 付费用例把结果交给收集器,跑完存进 ~/.parax/projects/<slug>/evals/,
// 并自动与上一次比。此前 $4.107 那次 autoplan 串跑的数据只在 stderr 打了一行,
// 除了贴进对话**哪儿都没存** —— 下次跑不知道是快了慢了、贵了便宜了。
//
// 接线模式照参考实现 test/helpers/e2e-helpers.ts:160-194:
// 每个付费文件建一个收集器 → 每条用例 record 一次 → 文件收尾 finalize 一次。

/** 本轮跑的是哪个档位。给结果文件命名与"跟同档比"用。 */
function currentTier(): EvalTier {
    if (process.env["PARAX_EVALS_CODEX"] === "1") { return "codex"; }
    const t = process.env["PARAX_EVALS_TIER"];
    return t === "periodic" ? "periodic" : "gate";
}

/**
 * 建一个收集器。**没开付费开关时返回 null** —— 免费跑不该在用户的
 * ~/.parax 下留任何东西。所有 record/finalize 都对 null 安全。
 */
export function createEvalCollector(): EvalCollector | null {
    return process.env["PARAX_EVALS"] ? new EvalCollector(currentTier()) : null;
}

/**
 * 把一次 `runSkill` 的结果记进收集器。
 *
 * `passed` 由调用方传:一条用例"过没过"是它自己的断言说了算,
 * 不能拿 `exitReason === "success"` 冒充 —— 代理正常退出但断言挂了,
 * 那仍然是挂。参考实现在这里取的是 exitReason,parax 不照抄这一点。
 */
export function recordEval(
    collector: EvalCollector | null,
    opts: {
        name: string;
        suite: string;
        passed: boolean;
        result: {
            costUsd: number; duration: number; turnsUsed: number;
            exitReason: string; model: string;
            toolCalls: readonly {tool: string}[];
        };
        transcriptDir?: string;
        error?: string;
    },
): void {
    if (!collector) { return; }
    collector.add({
        name: opts.name,
        suite: opts.suite,
        passed: opts.passed,
        durationMs: opts.result.duration,
        costUsd: opts.result.costUsd,
        turnsUsed: opts.result.turnsUsed,
        model: opts.result.model,
        exitReason: opts.result.exitReason,
        toolCounts: countTools(opts.result.toolCalls),
        ...(opts.transcriptDir ? {transcriptDir: opts.transcriptDir} : {}),
        ...(opts.error ? {error: opts.error} : {}),
    });
}

/** 文件收尾时调一次。null 安全,没记过东西时也不写文件。 */
export function finalizeEvalCollector(collector: EvalCollector | null): void {
    collector?.finalize();
}
