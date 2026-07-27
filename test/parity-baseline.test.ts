/**
 * @fileoverview 散文黄金基线门。免费,纯扫盘。
 *
 * 移植自参考实现 test/parity-suite.test.ts + test/helpers/parity-harness.ts。
 * 机制与判据轴照抄(mustContain / mustHaveHeadings / maxSizeRatio / minBytes /
 * maxSkeletonBytes),说明见 test/helpers/parity-baseline.ts 文件头。
 *
 * ## 它补的洞
 *
 * parax 19 个技能 13308 行散文,此前**没有任何守卫盯着它被改坏**。现有的门各管一段:
 * skill-check 管"产物与模板同步"、carve 守卫管"分段顺序"、resolver 矩阵管"占位符
 * 有消费者" —— 没有一个能发现"某次压缩把承重散文删没了"或"某次加料让骨架翻倍"。
 *
 * ## 一处有意的偏离:判据由产物推导,不手写每技能短语
 *
 * 参考实现的 MONOLITH_INVARIANTS 是**手写**的(每个技能列 mustContain: ['ceo','eng',
 * 'design'] 这种)。parax 不照抄这个形态,原因是实测出来的一条事实:
 *
 *   13 个声明了 preamble-tier 的技能,产物里**恰好**都有那 8 个前言 H2 标题;
 *   没声明的 6 个(bdd/careful/checklists/freeze/tdd/unfreeze)一个都没有。
 *   对应关系精确成立,零例外。
 *
 * 所以通用结构判据从 frontmatter 推导即可,不必手写 19 份清单 —— 手写清单会随
 * 散文演进腐坏,而推导出来的判据跟着真实契约走。**每技能的专属承重短语**仍然手写
 * (见 SKILL_PHRASES),那部分推导不出来。
 *
 * ## 基线怎么更新
 *
 * 散文合理增长时主动 rebase:重跑捕获、换版本号、在提交信息里写清为什么涨。
 * 参考实现换过三次基线,每次都注明原因,旧基线留作审计轨迹。
 * **禁止的是"调高上限让它过"而不写理由。**
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {join} from "node:path";
import {
    captureBaseline, checkSkillParity, discoverSkills, readSkillForParity,
    type ParityBaseline, type ParityInvariant,
} from "./helpers/parity-baseline.ts";

const ROOT = join(import.meta.dir, "..");
const BASELINE_TAG = "v0.1.0.0";
const BASELINE_PATH = join(ROOT, "test", "fixtures", `parity-baseline-${BASELINE_TAG}.json`);

/** 声明了 preamble-tier 的技能,产物里必须有这些前言标题。实测 13/13 成立。 */
const PREAMBLE_HEADINGS: readonly string[] = [
    "## Preamble (run first)",
    "## Skill Invocation During Plan Mode",
    "## Plan Mode Safe Operations",
    "## Voice",
];

/**
 * 每技能的专属承重短语 —— 这部分推导不出来,只能手写。
 * 取自各技能散文里真实存在、且删掉就等于功能没了的字样。
 */
const SKILL_PHRASES: Readonly<Record<string, readonly string[]>> = {
    plan: ["plan.md", "Search Before Building"],
    autoplan: ["plan-review", "plan-eng-review", "via\":\"autoplan"],
    "plan-review": ["PARAX REVIEW REPORT", "parax-review-log.ts write"],
    "plan-eng-review": ["PARAX REVIEW REPORT", "critical_gaps"],
    "plan-case": ["Given", "When", "Then"],
    implement: ["risk_accepted", "plan-eng-review"],
    review: ["confidence", "CRITICAL", "quality_score"],
    ship: ["CHANGELOG", "VERSION", "parax-review-log.ts write"],
    codex: ["parax-codex.ts", "read-only"],
    learn: ["parax-learning.ts"],
    codegraph: ["codegraph"],
    "plan-tune": ["AskUserQuestion"],
    "parax-upgrade": ["upgrade"],
    checklists: ["security", "testing"],
    bdd: ["Given", "When", "Then"],
    tdd: ["RED", "GREEN", "REFACTOR"],
    careful: ["rm -rf"],
    freeze: ["boundary"],
    unfreeze: ["unfreeze"],
};

/** 按盘上事实推导每个技能的判据。 */
function invariantFor(skill: string, baseline: ParityBaseline): ParityInvariant {
    const md = readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8");
    const hasPreamble = /^preamble-tier:/m.test(md);
    const entry = baseline.skills[skill];
    const read = readSkillForParity(ROOT, skill);
    return {
        skill,
        mustContain: SKILL_PHRASES[skill] ?? [],
        mustHaveHeadings: hasPreamble ? PREAMBLE_HEADINGS : [],
        // 1.10:留出正常演进的空间,但拦得住翻倍。参考实现用 1.05~1.09 并按技能微调,
        // parax 首个基线先用统一值,等真撞上再按技能放宽并写明理由。
        maxSizeRatio: 1.10,
        // 下限取基线的 85% —— 掉出这个区间不是"压缩",是删空。
        minBytes: entry ? Math.floor(entry.unionBytes * 0.85) : undefined,
        // 分段技能:常驻骨架不许比基线胖 10%。这条是分段化收益的守卫,
        // 没有它,为了让胖骨架过关而调低 minBytes 会把体积下限变成摆设
        // (参考实现记的 Codex #12)。
        maxSkeletonBytes: read.sectioned && entry
            ? Math.ceil(entry.skeletonBytes * 1.10)
            : undefined,
    };
}

describe("散文黄金基线（免费，静态）", () => {
    test("基线文件在盘上", () => {
        expect(existsSync(BASELINE_PATH), `缺基线快照 ${BASELINE_PATH} —— 用 captureBaseline 重新捕获`).toBe(true);
    });

    const baseline: ParityBaseline = JSON.parse(readFileSync(BASELINE_PATH, "utf8"));

    test("基线内容没被改过（SHA256 钉死）", () => {
        // 移植自参考实现 test/parity-baseline-integrity.test.ts 的最后一条。
        // 基线是所有对比的**基准**:它被人手改一个数字,下游每一条"体积没超"的结论
        // 都建立在假基准上,而且看不出来 —— 自洽检查也查不出(改得自洽就行)。
        // 钉内容哈希是最强的那道:改一个字节就红。
        //
        // 合法更新基线时(散文合理增长后 rebase):重跑捕获 → 换 tag → 更新这里的
        // EXPECTED_HASH → **在提交信息里写明为什么涨**。禁止的是只改哈希让它过。
        // 重新取值:sha256sum test/fixtures/parity-baseline-<tag>.json
        const EXPECTED_HASH = "877b0e7859ba16ace5ecdea28b1a89e6632180d0d0d2ee1ed65345c1a0f2bb9e";
        const actual = createHash("sha256").update(readFileSync(BASELINE_PATH)).digest("hex");
        expect(actual,
            `基线内容变了。\n  期望: ${EXPECTED_HASH}\n  实际: ${actual}\n` +
            `确是有意重新捕获 → 更新 EXPECTED_HASH，并在提交信息里说明散文为什么涨；\n` +
            `不是有意的 → 从 git 历史恢复这个文件。`,
        ).toBe(EXPECTED_HASH);
    });

    test("基线的 tag 与文件名一致（防改名式篡改）", () => {
        expect(baseline.tag, `基线 tag 与文件名对不上 —— 文件是 ${BASELINE_TAG} 的`).toBe(BASELINE_TAG);
    });

    test("基线本身自洽:技能数、字节数与逐条记录对得上", () => {
        // 基线是手工可编辑的 JSON。数字被人改过而记录没改,后面所有比对都建立在
        // 一个假基准上 —— 参考实现 parity-baseline-integrity 就是防这个。
        const rows = Object.values(baseline.skills);
        expect(rows.length).toBe(baseline.totalSkills);
        expect(rows.reduce((s, r) => s + r.unionBytes, 0)).toBe(baseline.totalCorpusBytes);
        for (const r of rows) {
            expect(r.unionBytes, `${r.skill}: 并集不该小于骨架`).toBeGreaterThanOrEqual(r.skeletonBytes);
            expect(r.skeletonBytes, `${r.skill}: 骨架字节数不是正数`).toBeGreaterThan(0);
            // 非分段技能的并集必须等于骨架 —— 不等说明捕获时把别的东西算进去了
            if (!r.sectioned) {
                expect(r.unionBytes, `${r.skill}: 非分段技能并集≠骨架`).toBe(r.skeletonBytes);
            }
        }
    });

    test("基线覆盖盘上每一个技能", () => {
        const onDisk = discoverSkills(ROOT);
        const missing = onDisk.filter((s) => !baseline.skills[s]);
        const stale = Object.keys(baseline.skills).filter((s) => !onDisk.includes(s));
        expect(missing, "这些技能不在基线里 —— 新增技能后要重新捕获基线").toEqual([]);
        expect(stale, "基线里有盘上不存在的技能").toEqual([]);
    });

    test("每个技能都有专属承重短语登记", () => {
        // 没登记 = 这个技能的内容没人盯着,只剩体积在管。
        const missing = discoverSkills(ROOT).filter((s) => (SKILL_PHRASES[s] ?? []).length === 0);
        expect(missing, "这些技能没登记承重短语").toEqual([]);
    });

    for (const skill of discoverSkills(ROOT)) {
        test(`${skill}: 承重短语、必需标题、体积上下限都还在`, () => {
            const result = checkSkillParity(ROOT, invariantFor(skill, baseline), baseline.skills[skill]);
            expect(result.failures).toEqual([]);
        });
    }

    test("捕获器可重现:同一盘面连拍两次结果一致（时间戳除外）", () => {
        const a = captureBaseline(ROOT, "t");
        const b = captureBaseline(ROOT, "t");
        expect(a.skills).toEqual(b.skills);
        expect(a.totalCorpusBytes).toBe(b.totalCorpusBytes);
    });
});
