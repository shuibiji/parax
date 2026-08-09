/**
 * @fileoverview 分段技能的**对照组**:同一份散文,不拆分段,合成一整篇。
 *
 * ## 为什么要这个东西
 *
 * 4 个技能被拆成了"骨架 + 按需分段"(skills/{plan,plan-review,plan-eng-review,ship}/sections/)。
 * 拆的时候承诺的是"内容搬走,不是删掉"——
 * `test/helpers/parity-baseline.ts:24-27` 就是照这句话量的:量并集,不量骨架。
 *
 * 但并集只证明**字节还在**。没有一条测试证明**模型读完之后干出来的活没变差**:
 * 骨架里那句 STOP 指针要是模型没照做、或照做了但读完就忘了上文,产物会悄悄退化,
 * 而 parity-baseline、skill-check、carve 守卫**三道门全绿** —— 它们量的都是文本,
 * 不是行为。
 *
 * A/B 需要一个对照组:同一份散文、同一道题、唯一的差别是"分段 vs 不分段"。
 * 这个文件就造那个对照组。
 *
 * ## 对照组不是我手工拼的,是机制自己的另一条分支
 *
 * `scripts/resolvers/gen-sections.ts:112-127` 本来就有两条分支:
 *   - claude 宿主   → `{{SECTION:id}}` 出一句 "STOP,先 Read 分段文件"
 *   - 其他宿主      → `{{SECTION:id}}` **直接内联分段模板原文**(保持单体)
 * `genSectionIndex` 同理:claude 出索引表,其他宿主出空串(全内联了,索引是噪音)。
 *
 * 所以"不分段的那一篇"是**产品里真有的形态**,不是为测试临时拼的。这里做的只是:
 * 把两个 SECTION 占位符按非 claude 分支解析,其余占位符仍按 claude 解析。
 * 这样两臂之间**只差分段这一个变量** —— 直接拿 codex 宿主的产物当对照组是不行的,
 * 那份还剥掉了依赖钩子的提问调优段落(scripts/resolvers/preamble/gen-question-tuning.ts),
 * 差异就不止一处,A/B 测出来的差别归不到分段头上。
 *
 * ## 只对本仓库有效
 *
 * `genSection` 读的是它自己写死的 `scripts/../skills`(gen-sections.ts:24),
 * 不接受外部根目录。所以这里也不收 repoRoot 参数 —— 收了是空头承诺。
 */
import {readFileSync, existsSync, readdirSync} from "node:fs";
import {join} from "node:path";
import {genSection, genSectionIndex} from "../../scripts/resolvers/gen-sections.ts";
import type {BuildContext} from "../../scripts/resolvers/index.ts";
import {renderTemplate} from "../../scripts/gen-skill-docs.ts";

const REPO = join(import.meta.dir, "..", "..");

/** 盘上所有**分段**技能(以 sections/manifest.json 存在为准,与 gen-sections.ts 同一判据)。 */
export function sectionedSkills(): string[] {
    const dir = join(REPO, "skills");
    return readdirSync(dir, {withFileTypes: true})
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .filter((name) => existsSync(join(dir, name, "sections", "manifest.json")))
        .sort();
}

/**
 * 造一个只在 SECTION 系占位符上装作非 claude 宿主的上下文。
 *
 * `tier` 传 null:`genSection` / `genSectionIndex` 都不读它(它只被 PREAMBLE 用),
 * 而这个 ctx 也只喂给这两个函数。
 */
function inlineCtx(skill: string): BuildContext {
    const pluginRootVar = "${CLAUDE_PLUGIN_ROOT}";
    return {
        skillName: skill,
        tier: null,
        pluginRootVar,
        binDir: `${pluginRootVar}/bin/`,
        hostName: "codex",
    };
}

/**
 * 把一份技能模板里的 `{{SECTION:id}}` / `{{SECTION_INDEX:x}}` 按**内联**分支展开,
 * 其余占位符原样留着交给 renderTemplate。
 *
 * 内联进来的分段模板自己还带 `{{占位符}}`,靠 renderTemplate 的多趟解析继续展开 ——
 * 这正是 gen-sections.ts:129 那句注释说的机制,不是这里额外发明的。
 */
export function inlineSectionPlaceholders(tmpl: string, skill: string): string {
    const ctx = inlineCtx(skill);
    return tmpl.replace(/\{\{SECTION(_INDEX)?:([\w-]+)\}\}/g, (_m, index: string | undefined, arg: string) =>
        index ? genSectionIndex(ctx, arg) : genSection(ctx, arg));
}

const SELF_CHECK_HEADING = "## Section self-check (before you finish)";

/**
 * 删掉「分段自检」那一节。
 *
 * 这一节是**因为分段才存在**的:它让模型回头确认"索引表点名的分段我真的 Read 过"。
 * 对照组根本没有分段,也就没有什么可自检的 —— 留着它等于让对照组去找一个
 * 压根不存在的文件,白烧几轮,A/B 就会因为错误的原因判"分段版没变差"。
 * 所以删掉不是为了让测试好过,而是"没分段"这件事的题中之义。
 *
 * ## 一条**曾被我误判成缺陷**的事实(已核准与上游一致,不动)
 *
 * 这一节是 `skills/<skill>/SKILL.md.tmpl` 里的**字面散文**,不经生成器,
 * 于是**每个宿主的产物里都有**。而非 claude 宿主上:
 *   - `genSectionIndex` 返回空串(gen-sections.ts:132-134)——没有索引表
 *   - `genSection` 把分段原文内联(gen-sections.ts:126)——没有分段文件
 *   - 外宿主根本不产 sections/ 文件(scripts/gen-skill-docs.ts:174)
 * 于是 codex 版 4 个技能都写着"确认你 Read 了索引表点名的那个分段",
 * 其中 3 个还带着字面路径 `sections/review-sections.md`。
 *
 * 我一度把它当成 parax 的缺陷写进这里。**是错的,已撤回** —— 去上游按机制核过:
 *   - `~/.cache/parax-gstack-ref/plan-eng-review/SKILL.md.tmpl:155`
 *     与 `plan-design-review/SKILL.md.tmpl:292` 是**逐字同一句**,
 *     连 `sections/review-sections.md` 这个字面路径都一样;
 *   - gstack 的 codex 宿主只跳过 `['codex']` 一个技能(hosts/codex.ts:24),
 *     照样把这些技能发给 codex,悬空引用同样存在;
 *   - gstack 还把 codex 版 ship 钉成了 golden fixture
 *     (`test/fixtures/golden/codex-ship-SKILL.md:2780`),里面这一节原样保留。
 * 也就是说:parax 这里是**忠实移植**,不是移植走样。要改就是主动偏离上游,
 * 属于范围决策,不是修 bug —— 所以不动,也不要再有人把它当缺陷"顺手修掉"。
 *
 * (教训记在这:CLAUDE.md 6.1 —— 说"这是缺陷"之前必须先按机制搜上游。
 * 这次是先下结论后补搜,搜完结论就反了。)
 */
function stripSelfCheck(text: string): string {
    const start = text.indexOf(SELF_CHECK_HEADING);
    if (start === -1) {
        // 4 个分段技能全都有这一节。找不到 = 散文改了而这里没跟上,
        // 静默返回原文会让对照组悄悄退化成"带着悬空指令的那一版"。
        throw new Error(`造不出对照组:找不到「${SELF_CHECK_HEADING}」,散文形状变了`);
    }
    const rest = text.slice(start + SELF_CHECK_HEADING.length);
    const next = rest.search(/^(?:## |---$)/m);
    return text.slice(0, start) + (next === -1 ? "" : rest.slice(next));
}

/**
 * 造出一个分段技能的**单体版** SKILL.md:同一份散文,没有分段指针,没有索引表,
 * 也没有分段自检。
 *
 * 与盘上那份 `skills/<skill>/SKILL.md` 的差别只有"分段与否"这一件事 ——
 * 其余占位符走的是同一个 claude 宿主配置。
 */
export function buildInlinedSkill(skill: string): string {
    const tmplPath = join(REPO, "skills", skill, "SKILL.md.tmpl");
    if (!existsSync(tmplPath)) {
        throw new Error(`造不出单体版:${tmplPath} 不在盘上`);
    }
    const tmpl = stripSelfCheck(readFileSync(tmplPath, "utf8"));
    return renderTemplate(inlineSectionPlaceholders(tmpl, skill), skill);
}
