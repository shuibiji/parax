/**
 * @fileoverview 技能覆盖登记表——只有数据,没有逻辑。
 *
 * 每个 skill 一条,声明"这个 skill 由谁盯着"。配套的对账检查在
 * skill-coverage-checks.ts:盘上有 skill 却没登记 → 失败;登记了盘上却没有 → 失败。
 * 于是新加一个 skill 而忘了写测试,构建当场红,不是等谁想起来。
 *
 * 为什么要有这张表:测试文件是平铺的,文件名跟 skill 名没有强制关系,光看目录
 * 看不出"这个 skill 到底有没有人管"。表把这层关系写死。
 *
 * kind 说的是"这个 skill 要不要真跑一次代理才能验":
 *  - static   → 读产物断言就够。它没有自己的执行流(纯规则集、纯守卫、纯 CLI 门面)。
 *  - plan     → 要摆一个 plan.md 样例,跑起来看它读没读该读的东西。
 *  - prompt   → 不用样例文件,一句话提示就能把它驱动起来。
 *  - external → 要一整套复杂前置(git 状态、版本文件、CHANGELOG),得有自己的专门
 *               测试文件;这里只登记那个文件的路径,由对账检查确认它真的存在。
 *
 * 判据(定这四类时用的那把尺):正确与否取决于代理怎么理解、选读哪一段、跑哪些
 * 工具,或者取决于一个静态读文件看不出来的结果 —— 这种才要真跑;否则 static。
 */

/** 一个 skill 的覆盖声明。 */
export interface SkillCoverage {
    /** 目录名,必须等于 skills/<name>/ */
    skill: string;
    /** 这个 skill 的哪种模式;不分模式的填 "n/a" */
    mode: "pipeline" | "standalone" | "n/a";
    /** 要不要真跑代理,以及怎么跑 */
    kind: "static" | "plan" | "prompt" | "external";
    /** 为什么是这一类。写给下一个改这张表的人看,不是装饰。 */
    reason: string;
    /** kind === "external" 时必填:那个专门测试文件的仓库相对路径。对账检查会确认它在盘上。 */
    externalTest?: string;
    /**
     * 分层意向,**当前不生效**。真跑那批用例建好、量过实际耗时之前,不分层——
     * 全部挂在一个 EVALS 开关后面。这一列是给那次测量之后做决定用的输入。
     */
    proposedTier?: "gate" | "periodic";
}

/**
 * 19 个 skill 的覆盖表。每个 skill 至少一条;流水线那六个按模式各一条,因为
 * 两种模式走的是不同的路。
 */
export const SKILL_COVERAGE: SkillCoverage[] = [
    // ── 流水线六步,每步两种模式 ──
    {
        skill: "plan", mode: "pipeline", kind: "prompt",
        reason: "分段化(1 段);一句需求就能驱动;要验它读了自己的分段",
        proposedTier: "gate",
    },
    {
        skill: "plan", mode: "standalone", kind: "static",
        reason: "standalone 分支在这里几乎不存在(全文 2 处提及);先只上结构地板,真要覆盖之前先读它的分支实际做什么",
    },
    {
        skill: "autoplan", mode: "pipeline", kind: "plan",
        reason: "编排两个计划评审;要验阶段顺序,而顺序只有真跑才看得出",
        proposedTier: "gate",
    },
    {
        skill: "autoplan", mode: "standalone", kind: "plan",
        reason: "standalone 分支在这里是实的(全文 10 处);要验它真的走了那条分支",
        proposedTier: "gate",
    },
    {
        skill: "plan-case", mode: "pipeline", kind: "plan",
        reason: "吃 plan.md 产出用例文件;要验产出的东西是 Gherkin 形状——这同时是 bdd 规则集的消费方验证",
        proposedTier: "gate",
    },
    {
        skill: "plan-case", mode: "standalone", kind: "static",
        reason: "standalone 分支很薄(3 处提及);同 plan,先结构地板",
    },
    {
        skill: "implement", mode: "pipeline", kind: "plan",
        reason: "要验它读了计划点名的东西,并且动作顺序是先测后码——这同时是 tdd 规则集的消费方验证",
        proposedTier: "gate",
    },
    {
        skill: "implement", mode: "standalone", kind: "plan",
        reason: "standalone 分支是实的(13 处);要验它说明了没有计划,并且照样上清单",
        proposedTier: "gate",
    },
    {
        skill: "review", mode: "pipeline", kind: "static",
        reason: "目标是 external(埋真缺陷验它抓不抓得到,同时验 checklists 被真的用上了),但真跑那批还没建。" +
            "现在只有结构地板。等 skill-e2e-review-planted-defect.test.ts 写出来,这条改回 external 并填 externalTest",
        proposedTier: "periodic",
    },
    {
        skill: "review", mode: "standalone", kind: "static",
        reason: "目标是 external(没有计划就没有验收标准,要验它不谎称验了计划相关的东西),同上等真跑那批",
        proposedTier: "gate",
    },
    {
        skill: "ship", mode: "pipeline", kind: "static",
        reason: "目标是 external(7 段,要 git+VERSION+CHANGELOG 一整套前置,验动作指纹),同上等真跑那批",
        proposedTier: "gate",
    },
    {
        skill: "ship", mode: "standalone", kind: "static",
        reason: "目标是 external(同一套前置但没有计划文件,验计划相关步骤真的自己跳过),同上等真跑那批",
        proposedTier: "gate",
    },

    // ── 计划阶段的两个评审:都分段化了 ──
    {
        skill: "plan-review", mode: "pipeline", kind: "plan",
        reason: "分段化(1 段);要摆 plan.md 样例,验它读了自己的分段",
        proposedTier: "gate",
    },
    {
        skill: "plan-eng-review", mode: "pipeline", kind: "plan",
        reason: "分段化(1 段);同上",
        proposedTier: "gate",
    },

    // ── 规则集:自己没有执行流,由消费方那边验它被真的用上了 ──
    {
        skill: "checklists", mode: "n/a", kind: "static",
        reason: "共用规则集,review 和 implement 读它;规则有没有被真的应用,由 review 那个埋雷用例验",
    },
    {
        skill: "bdd", mode: "n/a", kind: "static",
        reason: "写用例的规则集,plan-case 读它;有没有被应用,由 plan-case 那个用例验产出是不是 Gherkin 形状",
    },
    {
        skill: "tdd", mode: "n/a", kind: "static",
        reason: "先测后码的规则集,implement 读它;有没有被应用,由 implement 用例验动作顺序",
    },

    // ── 守卫类:行为是钩子,直接测钩子比真跑代理准 ──
    {
        skill: "careful", mode: "n/a", kind: "static",
        reason: "危险命令拦截,行为在钩子里;钩子测试比真跑代理确定",
    },
    {
        skill: "freeze", mode: "n/a", kind: "static",
        reason: "目录写冻结,同上",
    },
    {
        skill: "unfreeze", mode: "n/a", kind: "static",
        reason: "解冻,同上",
    },

    // ── CLI 门面:命令测试就是它们的覆盖 ──
    {
        skill: "learn", mode: "n/a", kind: "static",
        reason: "经验库的查询界面;真实行为在 parax-learning.ts,那个命令的测试就是覆盖",
    },
    {
        skill: "plan-tune", mode: "n/a", kind: "static",
        reason: "提问偏好管理;真实行为在 parax-question-preference.ts",
    },
    {
        skill: "parax-upgrade", mode: "n/a", kind: "static",
        reason: "升级流程;真实行为在 parax-upgrade-check.ts",
    },
    {
        skill: "codex", mode: "n/a", kind: "static",
        reason: "第二意见适配器;已有 4 个测试文件盯着 parax-codex.ts 的解析与降级",
    },
    {
        skill: "codegraph", mode: "n/a", kind: "static",
        reason: "接外部 MCP 工具。真跑需要一个受控的 MCP 替身,而那个契约还没有证据;先只测适配器(假可执行文件 + 隔离 PATH)加结构地板",
    },
];

/** 盘上分段化的 skill(有 sections/ 目录的),由对账检查跟盘上实际情况核对。 */
export const CARVED_SKILLS: readonly string[] = Object.freeze([
    "plan",
    "plan-review",
    "plan-eng-review",
    "ship",
]);
