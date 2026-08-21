/**
 * @fileoverview 完成度审计的三条缺口 —— 对齐 gstack 时查出来的。
 *
 * 查法：独立方只读 gstack `scripts/resolvers/review.ts:840-1112` 列出 111 条机制，
 * 我拿这张清单回查 parax。缺口台账在 `.notes/resolver-gaps.md`。
 *
 * 三条：
 * 1. 输出分组少两个（gstack `review.ts:961,967,971,974` 分四组，parax 只有两组）
 * 2. 计划文件找到后没有内容层验证（gstack `:865` 读前 20 行确认相关性）
 * 3. UNVERIFIABLE 逐项确认没有推荐默认值（gstack `:1013` 规定了推荐哪个）
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genCompletionAudit} from "../scripts/resolvers/gen-review-completion-audit.ts";

const ROOT = join(import.meta.dir, "..");
const review = genCompletionAudit("review");
const ship = genCompletionAudit("ship");
const shipEntry = readFileSync(join(ROOT, "skills/ship/SKILL.md.tmpl"), "utf8");
const shipProduct = readFileSync(join(ROOT, "skills/ship/SKILL.md"), "utf8");
const shipCompletionSection = readFileSync(
    join(ROOT, "skills/ship/sections/plan-completion.md"),
    "utf8",
);

/**
 * 只取输出模板那个围栏块。
 *
 * 不能拿全文 `indexOf` 找 `## Test Items` —— 分组规则的散文里也会提到这些标题名
 * （"an empty `## Migration Items` heading reads as a finding"），全文搜命中的是
 * 散文那句，顺序判据就废了。要守的是**模板长什么样**，就只看模板。
 */
function template(text: string): string {
    const m = text.match(/```\nCOMPLETION AUDIT[\s\S]*?\n```/);
    if (!m) { throw new Error("输出模板的围栏块没找到 —— 判据本身失效，不是被测对象的问题"); }
    return m[0];
}

describe("★ 完成度审计的输出分组", () => {
    /**
     * gstack 分四组：Implementation / Test / Migration / Cross-Repo。
     * parax 只有 Implementation / Cross-Repo —— 测试项和迁移项混进实现项里，
     * 读的人看不出"测试写了没""迁移建了没"。
     *
     * 抽条目那一步本来就要求给每条打 `CODE | TEST | MIGRATION | CONFIG | DOCS`
     * 分类（两边都有），分类打了却不按它分组输出，那个分类就白打了。
     */
    for (const [name, text] of [["review", review], ["ship", ship]] as const) {
        test(`★ ${name}：输出模板有 Test Items 分组`, () => {
            expect(template(text), `${name} 的输出模板没有 Test Items 分组 —— ` +
                "抽条目时打了 TEST 分类，输出却把它混进实现项")
                .toContain("## Test Items");
        });

        test(`★ ${name}：输出模板有 Migration Items 分组`, () => {
            expect(template(text), `${name} 的输出模板没有 Migration Items 分组 —— ` +
                "迁移建没建看不出来")
                .toContain("## Migration Items");
        });

        test(`★ ${name}：四个分组都在，且实现项在最前`, () => {
            const tpl = template(text);
            const impl = tpl.indexOf("## Implementation Items");
            const tests = tpl.indexOf("## Test Items");
            const migr = tpl.indexOf("## Migration Items");
            const cross = tpl.indexOf("## Cross-Repo / External Items");
            expect(impl, "没有 Implementation Items").toBeGreaterThanOrEqual(0);
            expect(tests, "Test Items 要排在实现项之后").toBeGreaterThan(impl);
            expect(migr, "Migration Items 要排在测试项之后").toBeGreaterThan(tests);
            expect(cross, "Cross-Repo 要排在最后").toBeGreaterThan(migr);
        });

        test(`★ ${name}：分组规则写明 TEST / MIGRATION 各归哪一组`, () => {
            // 模板里有标题不等于模型知道怎么分。抽条目那步打的分类词必须和分组名接上。
            expect(text, `${name} 没写 TEST 分类归到哪一组`).toMatch(/`TEST`[^\n]{0,40}Test Items/);
            expect(text, `${name} 没写 MIGRATION 分类归到哪一组`)
                .toMatch(/`MIGRATION`[^\n]{0,40}Migration Items/);
        });
    }
});

describe("★ 计划文件的内容层验证", () => {
    /**
     * parax 靠 `parax-plan-locate.ts` 按文件名 + git 分支列表消歧 —— 那只解决
     * "文件名能被几个分支解释"。文件名对得上、内容却是另一个需求时（用户手改过
     * 文件名、或从别的分支拷过来的），定位命令认为它属于本分支，审计就直接拿去用。
     *
     * gstack `review.ts:865` 有内容层兜底：读前 20 行确认与当前分支的活相关，
     * 不相关就当没找到。这一条 parax 缺。
     */
    /*
     * 三条都用字面串，不用正则。
     * 上一版写成 `/treat (?:it )?as[^\n]{0,30}no plan/`，变异掉真正那条规则之后
     * 判据仍绿 —— 同一段里另一句「treating as no plan」把它顶住了。正则在赌
     * 措辞怎么写，赌输了就成了一条永远不会红的死守卫（CLAUDE.md 6.4）。
     */
    test("★ ship template uses the shared project-plan selection policy", () => {
        expect(shipEntry).toContain("{{PLAN_SELECTION_POLICY:standalone}}");
    });

    test("★ ship reads the complete selected plan and checks request relevance", () => {
        const selection = shipProduct.indexOf("Read the selected plan in full");
        const freeze = shipProduct.indexOf("Freeze these workflow values");
        expect(selection).toBeGreaterThan(-1);
        expect(freeze).toBeGreaterThan(selection);
        expect(shipProduct.replace(/\s+/g, " "))
            .toContain("confirm that its stated goal matches the current request or work");
    });

    test("★ a relevance mismatch never silently degrades pipeline to standalone", () => {
        const flat = shipProduct.replace(/\s+/g, " ");
        expect(flat).toContain("On a mismatch, do not switch silently");
        expect(flat).toContain("ask for the intended exact plan in an interactive session");
        expect(flat).toContain("report BLOCKED in a spawned or headless session");
    });

    test("★ ship：完成审计只读父流程冻结的路径，不得又改口读泛指 plan.md", () => {
        for (const [source, text] of [
            ["resolver", ship],
            ["generated section", shipCompletionSection],
        ] as const) {
            expect(text, `${source} 丢了冻结计划约束`)
                .toContain("Use the frozen plan from the parent workflow");
            expect(text, `${source} 又让子代理读 plan.md，会覆盖冻结的 PLAN_PATH`)
                .not.toContain("Read plan.md.");
        }
    });
});

describe("★ UNVERIFIABLE 逐项确认的推荐默认值", () => {
    /**
     * 两边都要求逐项问、不许一揽子确认。但 gstack `review.ts:1013` 还规定了
     * **推荐哪个**：条目具体易验证 → 推荐 Y；关键路径（auth / DNS / 跨仓交付）
     * 且用户显出犹豫 → 推荐 N。
     *
     * parax 只说"逐项问"，没说推荐哪个 —— 模型每次自己拍，用户拿到的建议不一致。
     * 而 AskUserQuestion 的格式契约本身就要求每次都给 Recommendation
     * （`scripts/resolvers/preamble/gen-ask-user-format.ts`），这里不给依据，
     * 等于把判断丢给模型即兴发挥。
     */
    /*
     * 判据只登记字面串，不管语序、不管换行。
     * 头两版写成 `/recommend[^\n]{0,80}concrete/` —— review 那份是
     * 「concrete … → recommend **Y**」，词序相反且跨行，判据自己红了两轮。
     * 这类正则在赌散文怎么排句子，赌不赢（CLAUDE.md 6.4）。
     */
    for (const [name, text] of [["review", review], ["ship", ship]] as const) {
        test(`★ ${name}：推荐 Y 的依据是"具体、好验证"`, () => {
            expect(text, `${name} 没写什么情况推荐 Y`)
                .toContain("concrete and easily verified");
        });

        test(`★ ${name}：推荐 N 的依据是"关键路径"`, () => {
            expect(text, `${name} 没写什么情况推荐 N`).toMatch(/critical[- ]path/i);
            expect(text, `${name} 没举关键路径是指什么 —— 只说"关键"等于没说`)
                .toMatch(/auth[, ]/i);
        });
    }
});

/*
 * ## 50 项上限必须说清「按什么排」
 *
 * 2026-08-10 查出（Codex 读散文报出，复核确认）：原文只写
 *   "Extract at most 50 items. If the plan has more, note: 'Showing top 50 of N plan items.'"
 * **「top 50」按什么排没写** —— 文档顺序，还是模型自己判断的重要性？
 *
 * 后果是死的：没进这 50 项的 **NOT DONE 计划项不会触发阻断闸**，
 * 而「Plan items NOT DONE with no user override」正是 ship 那份排他停止清单里的一条
 * （skills/ship/SKILL.md 的「**Only stop for:**」）。换一种排序，同一份计划
 * 就可能一次放行、一次拦下 —— **不可复现的门等于没有门**。
 *
 * 已改成：按计划文件里出现的顺序取前 50，禁止按相关性重排；
 * 超出部分不许当作已完成，要如实报「这次审计不完整」。
 *
 * 这段散文由 gen-review-completion-audit.ts 生成，**同时喂给 ship 的
 * plan-completion 分段与 review/SKILL.md**，所以两处产物一起钉。
 */
describe("★ 50 项上限：按文档顺序，且超出部分不许静默放行", () => {
    const CONSUMERS = [
        "skills/ship/sections/plan-completion.md",
        "skills/review/SKILL.md",
    ];

    test("生成器里写清了排序依据", () => {
        const text = genCompletionAudit("review");
        expect(text, "没写按计划文件出现顺序取").toMatch(/in the order they appear in the plan file/i);
        expect(text, "没禁掉按相关性重排 —— 那正是不可复现的来源")
            .toMatch(/never a relevance re-ranking/i);
    });

    test("★ 写明了为什么 —— 少了理由，下一个人会觉得这句啰嗦删掉", () => {
        expect(genCompletionAudit("review"), "没写清重排会导致同一份计划一次过一次挂")
            .toMatch(/pass one run and block the next/i);
    });

    test("★ 超出 50 项时不许当成「都做完了」", () => {
        const text = genCompletionAudit("review");
        expect(text, "没写超出部分不免责").toMatch(/overflow is NOT waived/i);
        expect(text, "没要求如实报「审计不完整」")
            .toMatch(/audit is incomplete/i);
    });

    test.each(CONSUMERS)("★ 产物 %s 里这条规矩真的在", (rel) => {
        // 只改生成器不重建的话,模型读到的还是老话。
        const md = readFileSync(join(ROOT, rel), "utf8");
        expect(md, `${rel} 里没有排序依据 —— 是不是忘了重建产物`)
            .toMatch(/in the order they appear in the plan file/i);
        expect(md, `${rel} 里还留着旧的「top 50」说法`).not.toContain("Showing top 50 of N");
    });
});
