/**
 * @fileoverview 开场白各段的合同 —— 13 个段此前零守卫。
 *
 * `preamble-assembly.test.ts` 守的是**组装入口**：分层、顺序、bash 块 echo 出的行、
 * 以及 Writing Style 三条。这份守的是**各段自己承诺的规矩**。
 *
 * 为什么值得单守：开场白是 13 个技能共用的，一段改坏是全线坏。
 * 而这些段里压着的多是"少一句就静默走错"的约束 —— 比如
 * 「写进度小结绝不许动 git」少了，模型会在小结里顺手 commit；
 * 「两个答案都要写配置」少了，偏好问一次没记住，下次开场白再问一遍。
 *
 * ## 分层完整性
 *
 * 第一组不是逐段列举，是**对账**：产出里出现的每个 `## ` 标题都必须在映射表里，
 * 表里的每一条都必须真的出现在它声明的层。新加一段而忘了声明分层 → 当场红。
 * 上游 `preamble-assembly.test.ts` 的 TIER2_ONLY 只列了 2 段，而 tier2 实际多出
 * 8 段 —— 漏掉的 6 段真漏进 tier 1 也没人会知道。这一组补的就是那个洞。
 *
 * ## 这一组不证明什么
 *
 * 只证明规矩写进了产物、位置对、分层对。**不证明代理运行时真照做** ——
 * 那要付费用例。界线跟 `preamble-assembly.test.ts:12-14` 划的是同一条。
 */
import {describe, expect, test} from "bun:test";
import {genPreamble} from "../scripts/resolvers/gen-preamble.ts";

const RUNTIME_ROOT = "${PARAX_ROOT}";
const BIN = "${PARAX_ROOT}/bin/";

/**
 * 生成指定层级的前言
 * @param tier 前言层级
 * @returns 完整前言文本
 */
const preamble = (tier: 1 | 2): string =>
    genPreamble(tier, RUNTIME_ROOT, BIN, "review", "claude", undefined);

const T1 = preamble(1);
const T2 = preamble(2);

/**
 * 折叠文本中的连续空白
 * @param value 原始文本
 * @returns 折叠后的单行文本
 */
const flat = (value: string): string => value.replace(/\s+/g, " ");
const F1 = flat(T1);
const F2 = flat(T2);

/**
 * 提取产物中的二级标题
 * @param output 前言产物
 * @returns 标题文本列表
 */
function headings(output: string): string[] {
    return output.split("\n").filter((line) => line.startsWith("## ")).map((line) => line.slice(3));
}

// 前言段标题与层级的对应关系
const TIER_MAP: ReadonlyArray<readonly [prefix: string, tier: 1 | 2]> = [
    ["Preamble (run first)", 1],
    ["Plan Mode Safe Operations", 1],
    ["Skill Invocation During Plan Mode", 1],
    ["Model-Specific Behavioral Patch", 1],
    ["Voice", 1],
    ["AI Knows a Lot. It Is Still a Dumbass.", 1],
    ["Artifact Language", 1],
    ["Completion Status Protocol", 1],
    ["Plan Status Footer", 1],
    ["Search Before Building", 1],
    ["First-run guidance", 1],
    ["Upgrade check", 1],
    ["Answer detail preference", 1],
    ["AskUserQuestion Format", 2],
    ["Routing and Artifact Setup", 2],
    // routing 段让代理往项目 CLAUDE.md 里贴的模板，内嵌标题，不是独立段。
    ["Skill routing", 2],
    ["Completeness", 2],
    ["Confusion Protocol", 2],
    ["Writing Style", 2],
    ["Context Recovery", 2],
    ["Context Health", 2],
    ["Question Tuning", 2],
];

describe("tier mapping matches generated sections in both directions", () => {
    test("every generated heading is registered", () => {
        const unmapped = [...new Set([...headings(T1), ...headings(T2)])]
            .filter((h) => !TIER_MAP.some(([p]) => h.startsWith(p)));
        expect(
            unmapped,
            `Generated headings missing from TIER_MAP:\n  ${unmapped.join("\n  ")}\n` +
            "Register every new preamble section so tier leakage cannot pass silently",
        ).toEqual([]);
    });

    test("every registered heading exists in generated output", () => {
        const all = [...headings(T1), ...headings(T2)];
        const zombies = TIER_MAP.filter(([p]) => !all.some((h) => h.startsWith(p))).map(([p]) => p);
        expect(zombies, `Registered headings missing from output:\n  ${zombies.join("\n  ")}`).toEqual([]);
    });

    for (const [prefix, tier] of TIER_MAP) {
        test(`${prefix} appears ${tier === 1 ? "in both tiers" : "only in tier 2"}`, () => {
            const in1 = headings(T1).some((h) => h.startsWith(prefix));
            const in2 = headings(T2).some((h) => h.startsWith(prefix));
            expect(in2, `tier 2 is missing ${prefix}`).toBe(true);
            if (tier === 1) {
                expect(in1, `tier 1 is missing shared section ${prefix}`).toBe(true);
            } else {
                expect(in1, `tier-2-only section leaked into tier 1: ${prefix}`).toBe(false);
            }
        });
    }
});

describe("Plan Mode gives invoked Skills precedence", () => {
    test("treats the Skill file as executable instructions", () => {
        // 少了这句，模型在计划模式里会把 SKILL.md 当资料读一遍就完事，一步不执行。
        expect(F1).toContain("Treat the skill file as executable instructions, not reference");
    });

    test("stops without calling ExitPlanMode at a STOP point", () => {
        expect(F1).toContain("At a STOP point, stop immediately");
        expect(F1).toContain("Do not continue the workflow or call ExitPlanMode there");
    });

    test("treats the first question as entering Plan Mode", () => {
        // 少了这句，模型会因为"计划模式不该有交互"而不敢提问，流程第一步就卡死。
        expect(F1).toContain("the first AskUserQuestion is the workflow entering plan mode, not a violation");
    });
});

describe("Slug declares the durable path shape", () => {
    test("declares the prepared slug and project store path", () => {
        expect(F1).toContain("$SLUG");
        expect(F1).toContain("~/.parax/projects/$SLUG/");
    });
});

describe("Voice applies direct language and user sovereignty", () => {
    test("bans the configured AI vocabulary in both tiers", () => {
        for (const [name, f] of [["tier1", F1], ["tier2", F2]] as const) {
            expect(f, `${name} is missing the AI vocabulary ban`).toContain("No AI vocabulary");
            expect(f, `${name} is missing the em dash ban`).toContain("No em dashes");
        }
    });

    test("leaves the final decision with the user in both tiers", () => {
        // 这条是产品原则，不是文风：两个模型都同意也只是建议。
        for (const [name, f] of [["tier1", F1], ["tier2", F2]] as const) {
            expect(f, `${name} is missing the cross-model recommendation boundary`)
                .toContain("Cross-model agreement is a recommendation, not a decision");
            expect(f, `${name} is missing the user decision boundary`).toContain("The user decides");
        }
    });

    test("keeps Good and Bad examples in tier 2 only", () => {
        // 例句是全版才有的；tier 1 是工具型技能，短版够用。
        expect(F2, "tier 2 is missing the Good example").toMatch(/Good: "auth\.ts:47/);
        expect(F1, "tier 1 must keep the short form without examples").not.toMatch(/Good: "auth\.ts:47/);
    });
});

describe("Completion Status defines outcomes and scope", () => {
    test("includes all four completion states", () => {
        for (const s of ["**DONE**", "**DONE_WITH_CONCERNS**", "**BLOCKED**", "**NEEDS_CONTEXT**"]) {
            expect(F1, `missing completion state ${s}`).toContain(s);
        }
    });

    test("states the three escalation triggers", () => {
        expect(F1).toContain("Escalate after 3 failed attempts");
    });

    test("limits the Plan footer gate to Plan-writing Skills", () => {
        // 少了这句，别的技能在计划模式里会以为自己也得先产出评审报告才能退出 ——
        // 要么卡死，要么凭空编一份。
        expect(F1).toContain("For operational skills that do not write the plan file this footer is a no-op");
    });

    test("requires execution evidence instead of treating files as completion", () => {
        expect(F1).toContain("Written code proves only that code exists");
        expect(F1).toContain("A test file proves only that a test was written");
        expect(F1).toContain("Completion requires evidence from actual execution");
    });
});

describe("Search Before Building grades evidence without replacing counter-evidence", () => {
    test("includes all three evidence layers", () => {
        expect(F1).toContain("Layer 1 (Established convention)");
        expect(F1).toContain("Layer 2 (Emerging practice)");
        expect(F1).toContain("Layer 3 (First principles)");
    });

    test("requires line-level source or direct URL evidence", () => {
        expect(F1).toContain("file path + line number + code snippet");
        expect(F1).toContain("URL + direct quote");
    });

    test("separates evidence strength from reasoning value", () => {
        /*
         * 只讲「Layer 3 = 文档没有 → 标成推断」的话，模型学到的是「Layer 3 是差档，
         * 躲着走」—— 于是宁可去引一篇**其实没解决问题的文档**，也不肯说
         * 「文档没覆盖，我从原理推的」。信心分表还会把 Layer 3 判低分、压进附录，
         * 这个激励是叠加的。
         *
         * 上游 gstack `preamble/generate-search-before-building.ts:7` 写的是
         * 「Layer 3 (first principles) — prize above all」，两个轴都讲了。
         * parax 此前只讲了证据强弱那一个。
         */
        expect(F1, "the evidence and reasoning axes are conflated")
            .toContain("Layer 3 is the weakest EVIDENCE, not the weakest THINKING");
        expect(F1, "unsettled documentation can still be cited as higher-layer evidence")
            .toContain("citing a document that does not settle the question in order to reach for a higher layer");
    });

    test("keeps counter-evidence separate and grades its results", () => {
        // 两半别混：这一段只管评估证据成色。少了这句边界，
        // 找反例那步的产出会绕过分级直接当结论用。
        expect(F1).toContain("It does not replace this grading");
    });

    test("starts from the real environment before proposing unfamiliar work", () => {
        expect(F1).toContain(
            "Start with the current codebase, platform capabilities, installed dependencies, and real precedent",
        );
        expect(F1).toContain("Precedent is evidence, not authority");
        expect(F1).toContain("label the work as exploration and test it");
        expect(F1).toContain("`${PARAX_ROOT}/PARAX.md`");
    });
});

describe("First-run and Upgrade guidance is one-time and non-blocking", () => {
    test("states that first-run guidance does not halt the task", () => {
        expect(F1).toContain("do NOT halt their task");
    });

    test("states that upgrade guidance does not halt the task", () => {
        expect(F1).toContain("continue with the current task");
        expect(F1).toContain("do NOT halt");
    });

    test("skips upgrade guidance in unattended sessions", () => {
        expect(F1).toContain("If `SESSION_KIND` is `spawned` or `headless`, skip this section silently");
    });

    test("writes the activation marker even without guidance", () => {
        expect(F1).toContain("show nothing, just run `touch ~/.parax/.activated");
    });
});

describe("Answer detail asks once and persists both choices", () => {
    test("asks only when all three conditions hold", () => {
        expect(F1).toContain(
            "If `EXPLAIN_PROMPTED` is `no` AND `EXPLAIN_LEVEL_SET` is `false` AND `SESSION_KIND` is `interactive`",
        );
    });

    test("persists the default choice as an explicit setting", () => {
        // 不写的话配置键一直空着，下次开场白探到「没设过」就又问一遍。
        expect(F1).toContain("parax-config.ts set explain_level default");
        expect(F1).toContain("parax-config.ts set explain_level terse");
    });

    test("treats a command-set preference as already answered", () => {
        expect(F1).toContain("user already chose by command — that counts as answered");
    });
});

describe("Routing maps user intent to host-scoped Skill configuration", () => {
    test("keeps intent on the left and public Skill names on the right", () => {
        // 左边写技能名等于要求用户先知道名字，而路由的意义正是不必知道。
        expect(F2).toContain("New requirement / break down a feature → invoke /parax:plan");
        expect(F2).toContain("Code review / check my diff → invoke /parax:review");
    });

    test("offers local shared and manual presets", () => {
        expect(F2).toContain("This machine only (recommended)");
        expect(F2).toContain("Share with the team");
        expect(F2).toContain("Manual invocation");
        expect(F2).toContain("--mode local");
        expect(F2).toContain("--mode shared");
        expect(F2).toContain("--mode manual");
    });

    test("keeps artifact migration explicit and separate from manual routing", () => {
        expect(F2).toContain("parax-artifacts.ts status");
        expect(F2).toContain("--scope local --migrate");
        expect(F2).toContain("--scope shared --migrate");
        expect(F2).toContain("C changes routing only");
        expect(F2).toContain("creates or switches a branch, stages files, commits, pushes");
    });

    test("skips routing setup in unattended sessions", () => {
        const at = F2.indexOf("## Routing and Artifact Setup");
        expect(at, "Routing and Artifact Setup section is missing").toBeGreaterThan(-1);
        expect(F2.slice(at, at + 200))
            .toContain("If `SESSION_KIND` is `spawned` or `headless`, skip this section silently");
    });
});

describe("Completeness scores only comparable coverage", () => {
    test("scores options only when coverage differs", () => {
        expect(F2).toContain("When options differ in coverage, include `Completeness: X/10`");
    });

    test("does not score options that differ in kind", () => {
        expect(F2).toContain("options differ in kind, not coverage — no completeness score");
        expect(F2).toContain("Do not fabricate scores");
    });

    test("keeps simple solutions compatible with complete confirmed behavior", () => {
        expect(F2).toContain("The simplest sufficient solution and complete implementation are compatible");
        expect(F2).toContain("Simplicity removes complexity that the task does not need");
        expect(F2).toContain("completeness covers every confirmed behavior, boundary, and failure path");
    });
});

describe("Confusion Protocol is limited to high-risk ambiguity", () => {
    test("names all four high-risk ambiguity categories", () => {
        expect(F2).toContain("architecture, data model, destructive scope, missing context");
    });

    test("requires two or three options with tradeoffs", () => {
        expect(F2).toContain("present 2-3 options with tradeoffs");
    });

    test("excludes routine coding and obvious changes", () => {
        expect(F2).toContain("Do not use for routine coding or obvious changes");
    });
});

describe("Context Health never mutates Git while summarizing progress", () => {
    test("stops and reassesses when work loops", () => {
        expect(F2).toContain("STOP and reassess");
    });

    test("forbids progress summaries from changing Git state", () => {
        // 这一段其余都是软要求，只有这条是硬的 —— 少了它，模型会在写小结时顺手提交。
        expect(F2).toContain("Progress summaries must NEVER mutate git state");
    });
});

/*
 * 与上游 gstack 逐段比对（2026-08-06）查出**同一类缺口三次**：
 * 规则留着，**校准锚丢了** —— 模型知道要做什么，不知道到什么程度才算。
 *
 *  1. 信心分表下三档丢了判分依据（已修，见 gen-confidence-calibration.ts）
 *  2. Completeness 丢了「什么才算确实无关」的例子（本轮修）
 *  3. 记经验丢了「省 5 分钟以上」的门槛（本轮修，在 gen-capture-learnings.ts）
 *
 * 这三条的共同点：删掉之后散文读起来照样通顺、测试照样全绿，
 * 只是模型每次自己拍一个标准。
 */
describe("calibration anchors make qualitative rules actionable", () => {
    test("defines concrete examples of genuinely unrelated work", () => {
        // 只说「genuinely unrelated work」的话，这个词本身没有边界 ——
        // 模型可以把任何不想做的事说成无关。上游给了两个锚：重写、跨季度迁移。
        expect(F2, "genuinely unrelated work has no calibration examples")
            .toContain("(a rewrite, a multi-quarter migration)");
    });
});
