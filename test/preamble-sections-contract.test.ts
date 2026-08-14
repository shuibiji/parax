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
const preamble = (tier: 1 | 2): string =>
    genPreamble(tier, RUNTIME_ROOT, BIN, "review", "claude", undefined);

const T1 = preamble(1);
const T2 = preamble(2);
/** 折叠空白后再比：散文换行位置变了不代表合同变了。 */
const flat = (s: string): string => s.replace(/\s+/g, " ");
const F1 = flat(T1);
const F2 = flat(T2);

/** 产出里所有 `## ` 标题（取到首个变量部分之前的稳定前缀）。 */
function headings(out: string): string[] {
    return out.split("\n").filter((l) => l.startsWith("## ")).map((l) => l.slice(3));
}

/**
 * 每个段标题该出现在哪一层。**键是稳定前缀** —— 有些标题带变量后缀
 * （模型名、整段跳过的条件），逐字写死会因为无关改动而假红。
 */
const TIER_MAP: ReadonlyArray<readonly [prefix: string, tier: 1 | 2]> = [
    ["Preamble (run first)", 1],
    ["Plan Mode Safe Operations", 1],
    ["Skill Invocation During Plan Mode", 1],
    ["Model-Specific Behavioral Patch", 1],
    ["Voice", 1],
    ["Completion Status Protocol", 1],
    ["Plan Status Footer", 1],
    ["Search Before Building", 1],
    ["First-run guidance", 1],
    ["Upgrade check", 1],
    ["Answer detail preference", 1],
    ["AskUserQuestion Format", 2],
    ["Routing Setup", 2],
    // routing 段让代理往项目 CLAUDE.md 里贴的模板，内嵌标题，不是独立段。
    ["Skill routing", 2],
    ["Completeness", 2],
    ["Confusion Protocol", 2],
    ["Writing Style", 2],
    ["Context Recovery", 2],
    ["Context Health", 2],
    ["Question Tuning", 2],
];

describe("★ 分层对账：产出与映射表双向", () => {
    test("★ 产出里每个标题都在映射表里 —— 新加段忘了声明分层就红", () => {
        const unmapped = [...new Set([...headings(T1), ...headings(T2)])]
            .filter((h) => !TIER_MAP.some(([p]) => h.startsWith(p)));
        expect(
            unmapped,
            `这些段没在 TIER_MAP 里声明分层:\n  ${unmapped.join("\n  ")}\n` +
            "新增开场白段落时要来这里加一条，否则它漏进错误的层也没人知道",
        ).toEqual([]);
    });

    test("★ 映射表里每一条都真的出现在产出里 —— 僵尸条目要红", () => {
        const all = [...headings(T1), ...headings(T2)];
        const zombies = TIER_MAP.filter(([p]) => !all.some((h) => h.startsWith(p))).map(([p]) => p);
        expect(zombies, `映射表里有产出里不存在的段:\n  ${zombies.join("\n  ")}`).toEqual([]);
    });

    for (const [prefix, tier] of TIER_MAP) {
        test(`★ 「${prefix}」${tier === 1 ? "两层都有" : "只在 tier 2"}`, () => {
            const in1 = headings(T1).some((h) => h.startsWith(prefix));
            const in2 = headings(T2).some((h) => h.startsWith(prefix));
            expect(in2, `tier 2 里找不到「${prefix}」`).toBe(true);
            if (tier === 1) {
                expect(in1, `「${prefix}」是 tier 1 段，tier 1 里却没有`).toBe(true);
            } else {
                expect(in1, `「${prefix}」是 tier 2 独有，却漏进了 tier 1`).toBe(false);
            }
        });
    }
});

describe("★ Plan Mode：技能优先于计划模式", () => {
    test("★ 技能文件是要执行的指令，不是参考资料", () => {
        // 少了这句，模型在计划模式里会把 SKILL.md 当资料读一遍就完事，一步不执行。
        expect(F1).toContain("Treat the skill file as executable instructions, not reference");
    });

    test("★ 遇到 STOP 就地停，不许顺手 ExitPlanMode", () => {
        expect(F1).toContain("At a STOP point, stop immediately");
        expect(F1).toContain("Do not continue the workflow or call ExitPlanMode there");
    });

    test("★ 第一次提问算进入计划模式，不算违规", () => {
        // 少了这句，模型会因为"计划模式不该有交互"而不敢提问，流程第一步就卡死。
        expect(F1).toContain("the first AskUserQuestion is the workflow entering plan mode, not a violation");
    });
});

describe("★ Slug：路径形状写死", () => {
    test("★ 声明 $SLUG 已备好，并给出存档路径形状", () => {
        expect(F1).toContain("$SLUG");
        expect(F1).toContain("~/.parax/projects/$SLUG/");
    });
});

describe("★ Voice：两层都禁 AI 腔，且最后由用户拍板", () => {
    test("★ 两层都禁那批 AI 词", () => {
        for (const [name, f] of [["tier1", F1], ["tier2", F2]] as const) {
            expect(f, `${name} 没禁 AI 词表`).toContain("No AI vocabulary");
            expect(f, `${name} 没禁破折号堆砌`).toContain("No em dashes");
        }
    });

    test("★ 两层都写明最终由用户决定", () => {
        // 这条是产品原则，不是文风：两个模型都同意也只是建议。
        for (const [name, f] of [["tier1", F1], ["tier2", F2]] as const) {
            expect(f, `${name} 少了「跨模型一致只是建议」`)
                .toContain("Cross-model agreement is a recommendation, not a decision");
            expect(f, `${name} 少了「用户决定」`).toContain("The user decides");
        }
    });

    test("★ tier 2 带 Good/Bad 例句，tier 1 不带", () => {
        // 例句是全版才有的；tier 1 是工具型技能，短版够用。
        expect(F2, "tier 2 少了 Good 例句").toMatch(/Good: "auth\.ts:47/);
        expect(F1, "tier 1 不该带例句（短版）").not.toMatch(/Good: "auth\.ts:47/);
    });
});

describe("★ Completion Status：四档齐全，且脚注划清适用范围", () => {
    test("★ 四个状态一个不少", () => {
        for (const s of ["**DONE**", "**DONE_WITH_CONCERNS**", "**BLOCKED**", "**NEEDS_CONTEXT**"]) {
            expect(F1, `少了状态 ${s}`).toContain(s);
        }
    });

    test("★ 升级的三个触发条件写明", () => {
        expect(F1).toContain("Escalate after 3 failed attempts");
    });

    test("★ 脚注写明那道退出门只针对写计划文件的技能", () => {
        // 少了这句，别的技能在计划模式里会以为自己也得先产出评审报告才能退出 ——
        // 要么卡死，要么凭空编一份。
        expect(F1).toContain("For operational skills that do not write the plan file this footer is a no-op");
    });
});

describe("★ Search Before Building：三层分级，且不越界去找反例", () => {
    test("★ 三层齐全", () => {
        expect(F1).toContain("Layer 1 (Established convention)");
        expect(F1).toContain("Layer 2 (Emerging practice)");
        expect(F1).toContain("Layer 3 (First principles)");
    });

    test("★ 证据要指到行号 / URL，不收口头断言", () => {
        expect(F1).toContain("file path + line number + code snippet");
        expect(F1).toContain("URL + direct quote");
    });

    test("★ 分清两个轴：Layer 3 是证据最弱，不是思考最差", () => {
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
        expect(F1, "没分清「证据最弱」与「思考最差」是两回事")
            .toContain("Layer 3 is the weakest EVIDENCE, not the weakest THINKING");
        expect(F1, "没挡住「为了够到高一层而引一篇不解决问题的文档」")
            .toContain("citing a document that does not settle the question in order to reach for a higher layer");
    });

    test("★ 找反例是另一步，且反例回来仍要按三层分级", () => {
        // 两半别混：这一段只管评估证据成色。少了这句边界，
        // 找反例那步的产出会绕过分级直接当结论用。
        expect(F1).toContain("It does not replace this grading");
    });
});

describe("★ First-run / Upgrade：只提示一次，且绝不打断手头的活", () => {
    test("★ 首跑提示明说不许打断", () => {
        expect(F1).toContain("do NOT halt their task");
    });

    test("★ 升级提示同样不许打断", () => {
        expect(F1).toContain("continue with the current task");
        expect(F1).toContain("do NOT halt");
    });

    test("★ 升级在无人值守会话里整段跳过", () => {
        expect(F1).toContain("If `SESSION_KIND` is `spawned` or `headless`, skip this section silently");
    });

    test("★ 什么都不提示时也要落标记 —— 否则下次又来一遍", () => {
        expect(F1).toContain("show nothing, just run `touch ~/.parax/.activated");
    });
});

describe("★ Answer detail：只问一次，两个答案都要落配置", () => {
    test("★ 三个条件同时满足才问", () => {
        expect(F1).toContain(
            "If `EXPLAIN_PROMPTED` is `no` AND `EXPLAIN_LEVEL_SET` is `false` AND `SESSION_KIND` is `interactive`",
        );
    });

    test("★ 选「保持默认」也要写配置", () => {
        // 不写的话配置键一直空着，下次开场白探到「没设过」就又问一遍。
        expect(F1).toContain("parax-config.ts set explain_level default");
        expect(F1).toContain("parax-config.ts set explain_level terse");
    });

    test("★ 用户用命令设过就算已答，不再问", () => {
        expect(F1).toContain("user already chose by command — that counts as answered");
    });
});

describe("★ Routing：左边写用户会说的话，不写技能名", () => {
    test("★ 路由表左边是意图，右边才是技能", () => {
        // 左边写技能名等于要求用户先知道名字，而路由的意义正是不必知道。
        expect(F2).toContain("New requirement / break down a feature → invoke /parax:plan");
        expect(F2).toContain("Code review / check my diff → invoke /parax:review");
    });

    test("★ 拒绝记在全局配置，并告诉用户怎么恢复", () => {
        expect(F2).toContain("parax-config.ts set routing_declined true");
        expect(F2).toContain("parax-config.ts set routing_declined false");
    });

    test("★ 无人值守会话整段跳过", () => {
        const at = F2.indexOf("## Routing Setup");
        expect(at, "找不到 Routing Setup 段").toBeGreaterThan(-1);
        expect(F2.slice(at, at + 200))
            .toContain("If `SESSION_KIND` is `spawned` or `headless`, skip this section silently");
    });
});

describe("★ Completeness：不许硬凑分数", () => {
    test("★ 只在覆盖程度不同时打分", () => {
        expect(F2).toContain("When options differ in coverage, include `Completeness: X/10`");
    });

    test("★ 做法不同要明说不打分，且禁止编造", () => {
        expect(F2).toContain("options differ in kind, not coverage — no completeness score");
        expect(F2).toContain("Do not fabricate scores");
    });
});

describe("★ Confusion Protocol：只管高风险，不管日常", () => {
    test("★ 四类高风险场景点名", () => {
        expect(F2).toContain("architecture, data model, destructive scope, missing context");
    });

    test("★ 停下来要给 2-3 个选项和取舍，不是空问一句", () => {
        expect(F2).toContain("present 2-3 options with tradeoffs");
    });

    test("★ 明写不适用于日常写码 —— 否则它会变成烦人精", () => {
        expect(F2).toContain("Do not use for routine coding or obvious changes");
    });
});

describe("★ Context Health：写进度小结绝不许动 git", () => {
    test("★ 打转就停并重估", () => {
        expect(F2).toContain("STOP and reassess");
    });

    test("★ 硬规矩：小结不许改动 git 状态", () => {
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
describe("★ 校准锚：光有规则不够，得说到什么程度才算", () => {
    test("★ Completeness 举出什么才算「确实无关的活」", () => {
        // 只说「genuinely unrelated work」的话，这个词本身没有边界 ——
        // 模型可以把任何不想做的事说成无关。上游给了两个锚：重写、跨季度迁移。
        expect(F2, "没给「确实无关」的例子，那个词就没有边界")
            .toContain("(a rewrite, a multi-quarter migration)");
    });
});
