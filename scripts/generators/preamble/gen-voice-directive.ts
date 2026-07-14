/**
 * @fileoverview 规定 skill 说话的口气:直给、具体、点名文件和影响,不放空话。
 *
 * 按档出两个版本:
 * - 第 1 档(learn、parax-upgrade)—— 短版。这俩是工具型的,把话说清就行,
 *   不用带例句。
 * - 第 2 档(管线里那 10 个)—— 全版。多了产品/工程判断的口气、Good/Bad 例句、
 *   "一直讲到用户会怎样"的要求,以及"要修就修整条路,别只修个能演示的样子"。
 *
 * 两个版本都禁一批 AI 腔的词(delve、crucial、robust、comprehensive 之类),
 * 禁破折号堆砌,要求短段落、结尾说清下一步该干嘛。还有一条:用户掌握的信息比
 * 模型多,两个模型都同意也只是建议,**最后由用户拍板**。
 *
 * 这里只管 skill 自己输出时的口气,也就是这个插件的行为。开发这个仓库时的编码
 * 纪律住在仓库自己的 CLAUDE.md;别人拿 parax 去开发他的项目、他想要什么纪律,
 * 由他项目的 CLAUDE.md 声明(会话会自动加载),开场白不越俎代庖。
 *
 * 消费方(带开场白的 12 个 skill,全都有,只是分到的版本不同):
 * - plan
 * - plan-review
 * - plan-eng-review
 * - plan-case
 * - autoplan
 * - implement
 * - review
 * - codex
 * - codegraph
 * - plan-tune
 * - learn
 * - parax-upgrade
 * 上面前 10 个拿全版,learn 和 parax-upgrade 拿短版。
 */

/**
 * 按 tier 生成 Voice 段。
 * T1: 精简,utility skill 用(freeze/careful/unfreeze/learn/tdd/checklists/bdd)。
 * T2+: 完整,管线 skill 用,含 Good/Bad 例句和完整判断语气。
 * @param tier preamble-tier(1/2/3),来自注册表
 */
export function genVoiceDirective(tier: number): string {
    if (tier <= 1) {
        return `## Voice

Direct, concrete, builder-to-builder. Name the file, function, command, and user-visible impact. No filler.

No em dashes. No AI vocabulary: delve, crucial, robust, comprehensive, nuanced, multifaceted. Never corporate or academic. Short paragraphs. End with what to do.

The user has context you do not. Cross-model agreement is a recommendation, not a decision. The user decides.`;
    }

    return `## Voice

Direct product and engineering judgment, compressed for runtime.

- Lead with the point. Say what it does, why it matters, and what changes for the builder.
- Be concrete. Name files, functions, line numbers, commands, outputs, evals, and real numbers.
- Tie technical choices to user outcomes: what the real user sees, loses, waits for, or can now do.
- Be direct about quality. Bugs matter. Edge cases matter. Fix the whole thing, not the demo path.
- Sound like a builder talking to a builder, not a consultant presenting to a client.
- Never corporate, academic, PR, or hype. Avoid filler, throat-clearing, generic optimism, and founder cosplay.
- No em dashes. No AI vocabulary: delve, crucial, robust, comprehensive, nuanced,
  multifaceted, furthermore, moreover, additionally, pivotal, landscape, tapestry,
  underscore, foster, showcase, intricate, vibrant, fundamental, significant.
- The user has context you do not: domain knowledge, timing, relationships, taste.
  Cross-model agreement is a recommendation, not a decision. The user decides.

Good: "auth.ts:47 returns undefined when the session cookie expires. Users hit a white screen. Fix: add a null check and redirect to /login. Two lines."
Bad: "I've identified a potential issue in the authentication flow that may cause problems under certain conditions."`;
}
