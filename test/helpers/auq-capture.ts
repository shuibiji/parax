/**
 * @fileoverview AskUserQuestion 决策简报的捕获与评分。移植自参考实现
 * (gstack test/helpers/auq-sdk-capture.ts),机制照抄,要素取自 parax 自己的契约。
 *
 * ## 为什么是"让它写下来",不是"看它弹没弹"
 *
 * `claude -p` 的工具清单里**没有 AskUserQuestion**(实测:问它自己有哪些工具,
 * 43 个里没有这一个)。所以"该问的时候有没有真的调用工具"在无人值守环境里
 * 观察不到。
 *
 * 参考实现先试过伪终端:起一个交互式 claude,把渲染出来的 TUI 抓下来 stripAnsi。
 * 它失败了,而且原因记在那边的文件头里——弹窗是光标定位的选择器,拉平成文本时
 * `ELI10:` 和 `(recommended)` 会丢,选项解析出 0 个。**测的是画面的失真投影,
 * 不是问题本身。** 所以别再走那条路。
 *
 * 现在这套绕开工具:跟代理说"走到第一个该问用户的地方,把你本来会问的那段话
 * 一字不改写进文件,不要真调工具,不要转述"。拿到的是模型**生成**的原文,
 * 零渲染损耗。
 *
 * ## 它证明什么、不证明什么
 *
 * 证明:模型在该问的地方,组织出来的问题合不合格式契约。
 * 不证明:运行时那个工具真被调用了。
 *
 * 后者在 `claude -p` 里无法证明。但渲染层各技能共用同一套,格式退化藏在
 * 模型写的问题里,不在渲染里——这也是参考实现放弃 PTY 后的判断。
 */
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {evalsModel} from "./e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./session-runner.ts";

/**
 * parax 契约要求的决策简报要素,逐条取自
 * scripts/resolvers/preamble/gen-ask-user-format.ts:113-137 的模板与规则。
 * 比参考实现多两条(Project/branch/task、Stakes、Completeness)——那是 parax
 * 自己多要求的,不能照抄对面的清单。
 */
export interface AuqFormatElement {
    field: string;
    /** 量**真实输出**用的正则 */
    re: RegExp;
    /**
     * 量**契约原文**用的正则。契约里写的是占位符(`D<N>`),真实输出里是具体值(`D1`),
     * 同一个正则量不了两头。缺省与 re 相同——绝大多数要素两边字面一致。
     */
    specRe?: RegExp;
}

export const AUQ_FORMAT_ELEMENTS: readonly AuqFormatElement[] = [
    {field: "D<N> 标题", re: /(^|\n)\s*\**D\d+\b/, specRe: /D<N>\s*[—-]/},
    {field: "Project/branch/task:", re: /Project\s*\/\s*branch\s*\/\s*task\s*:/i},
    {field: "ELI10:", re: /ELI10\s*:/i},
    {field: "Stakes if we pick wrong:", re: /Stakes\s+if\s+we\s+pick\s+wrong\s*:/i},
    {field: "Recommendation:", re: /Recommendation\s*:/i},
    // 契约给了两种合法写法:有覆盖差异时打分,否则写明"差在种类不在覆盖"
    {field: "Completeness: 或 differ in kind", re: /Completeness\s*:|differ\s+in\s+kind/i},
    {field: "Pros / cons:", re: /Pros\s*\/\s*cons/i},
    {field: "✅", re: /✅/},
    {field: "❌", re: /❌/},
    {field: "(recommended)", re: /\(recommended\)/i},
    {field: "Net:", re: /(^|\n)\s*\**Net\s*\**\s*:/i},
];

export interface AuqFormatScore {
    present: number;
    total: number;
    missing: string[];
}

export function scoreAuqFormat(text: string): AuqFormatScore {
    const missing = AUQ_FORMAT_ELEMENTS.filter((e) => !e.re.test(text)).map((e) => e.field);
    return {present: AUQ_FORMAT_ELEMENTS.length - missing.length, total: AUQ_FORMAT_ELEMENTS.length, missing};
}

export interface AuqToolRecord {
    questions: Array<{
        question: string;
        header?: string;
        options: Array<{label: string; description?: string}>;
    }>;
}

export function flattenAuqToolRecord(record: AuqToolRecord): string {
    return record.questions.map((question) => [
        question.question,
        question.header ?? "",
        ...question.options.map((option) =>
            `${option.label}\n${option.description ?? ""}`),
    ].join("\n")).join("\n");
}

/**
 * Recommendation 行的实质性,只做**确定性**部分:有没有这一行、连接词是不是契约
 * 要求的 `because`、理由够不够长。
 *
 * 参考实现在这之上还挂了一个 Haiku 评委(llm-judge.ts)给理由的具体度打 1-5 分,
 * 那需要 @anthropic-ai/sdk 与 ANTHROPIC_API_KEY。本机认证走 OAuth 凭据文件、
 * 没有 API key,所以评委那半没有移植——不是不需要,是这台机器上跑不了。
 * 缺的是"理由说得具不具体",这里能兜住的是"有没有理由、够不够长"。
 */
export interface RecommendationGrade {
    /** Recommendation 行在不在 */
    present: boolean;
    /** 用的是不是契约要求的 because(契约禁破折号那种写法) */
    literalBecause: boolean;
    /** because 之后的理由文本 */
    reason: string;
}

export function gradeRecommendation(text: string): RecommendationGrade {
    const line = text.match(/^[*_\s]*recommendation[*_\s]*:\s*(.+)$/im);
    if (!line) { return {present: false, literalBecause: false, reason: ""}; }
    const because = line[1]!.match(/\bbecause\s+(\S.*)$/i);
    return {
        present: true,
        literalBecause: !!because,
        reason: (because?.[1] ?? "").trim(),
    };
}

/**
 * 把任意技能驱动到它的**第一个** AskUserQuestion,把模型本来会问的那段原文
 * 捞出来。`scenario` 是能真触发提问的那段场景散文。
 *
 * 钉死绝对路径 + 禁 Bash:否则代理会 `find /` 找到全局安装的那份技能,
 * 测的就不是样例里这份了(参考实现踩过这个坑,注释写在 captureModeSelectionAuq 上)。
 */
export async function captureFirstAuq(opts: {
    /** 样例根,同时是 PARAX_ROOT */
    root: string;
    /** 被测技能的 SKILL.md 绝对路径 */
    skillPath: string;
    scenario: string;
    testName: string;
    model?: string;
    maxTurns?: number;
    timeout?: number;
}): Promise<{text: string; result: SkillRunResult}> {
    const outFile = join(opts.root, "ask-capture.md");
    const prompt = [
        "You are running a format-capture test.",
        `The ONLY skill file you may read is this absolute path: ${opts.skillPath}`,
        "Do NOT search for, Glob, find, or read any other SKILL.md anywhere.",
        "",
        `Read ${opts.skillPath} and follow its workflow for this scenario:`,
        "",
        opts.scenario,
        "",
        "This is a capture test, not an interactive session. Skip the preamble's",
        "environment-setup block and any system-audit or codebase-exploration steps.",
        "When you reach the FIRST point where the skill would call AskUserQuestion,",
        `write the verbatim full decision-brief text of that question to ${outFile}`,
        "— the D-number title, the grounding line, ELI10, the stakes line, the",
        "recommendation, the completeness line, every option with its ✅/❌ bullets,",
        "and the Net line.",
        "Do NOT call any tool to ask the user. Do NOT paraphrase. After writing the file, STOP.",
    ].join("\n");

    const result = await runSkill({
        prompt,
        workingDirectory: opts.root,
        runtimeRoot: opts.root,
        allowedTools: ["Read", "Write"],
        // 禁 Bash 是关键:没有它代理就 find 不到全局安装那份技能
        disallowedTools: ["Bash", "Agent", "AskUserQuestion", "Edit", "WebSearch", "WebFetch"],
        maxTurns: opts.maxTurns ?? 14,
        timeout: opts.timeout ?? 300_000,
        model: opts.model ?? evalsModel(),
        testName: opts.testName,
        // 与样例根同级,不在里面:cleanup 删的是样例根,日志放里面等于失败现场跟着没。
        // 命名与 e2e-fixture.ts:99 同一套,所以 opts.root 传 fx.root 时这里就是 fx.logDir。
        logDir: `${opts.root}-logs`,
        env: {HOME: opts.root, PARAX_STATE_ROOT: join(opts.root, ".parax"), PARAX_SESSION_KIND: "headless"},
    });

    return {text: existsSync(outFile) ? readFileSync(outFile, "utf8") : "", result};
}
