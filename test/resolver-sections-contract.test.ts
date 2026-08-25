/**
 * @fileoverview 十个生成器的合同 —— 它们此前一条守卫都没有。
 *
 * 挑的都是「少一句就静默走错」的承重规矩，不是逐字复述散文：
 *  - 外部意见的探测按 `exitCode` 分支，不按 `available`（后者在已知坏版本上仍为 true）
 *  - 提议前置技能时，`spawned` 会话必须选 B —— 开场白的提问失败兜底会自动选推荐项(A)，
 *    等于把没人看着的子会话推进 /plan 的交互提问
 *  - 评审报告必须完整暂存、校验后由共享写入器替换，且保留终末 CASE 的固定顺序
 *  - 反证搜不到先例时**绝不能写成「查无此法」** —— 一次搜索搜不着不等于世上没有
 *  - 台账没写 = 这轮评审没发生过（下游只读台账，不读给人看的报告）
 *
 * ## 这一组不证明什么
 *
 * 只证明规矩写进了产物、按 skill 分对了叉。**不证明代理运行时真照做** ——
 * 那要付费用例。界线与 `preamble-assembly.test.ts:12-14` 划的是同一条。
 */
import {describe, expect, test} from "bun:test";
import type {BuildContext} from "../scripts/resolvers/index.ts";
import {ALL_HOST_CONFIGS} from "../hosts/index.ts";
import codexHost from "../hosts/codex.ts";
import {genAntiShortcut} from "../scripts/resolvers/gen-anti-shortcut.ts";
import {genBaseBranchDetect} from "../scripts/resolvers/gen-base-branch-detect.ts";
import {genBenefitsFrom} from "../scripts/resolvers/gen-benefits-from.ts";
import {genCoAuthorTrailer} from "../scripts/resolvers/gen-co-author-trailer.ts";
import {genCounterEvidence} from "../scripts/resolvers/gen-counter-evidence.ts";
import {genOutsideVoice} from "../scripts/resolvers/gen-outside-voice.ts";
import {genParaxReviewLog} from "../scripts/resolvers/gen-parax-review-log.ts";
import {genPlanFileReviewReport} from "../scripts/resolvers/gen-plan-file-review-report.ts";
import {genPlanQuestionFormat} from "../scripts/resolvers/gen-plan-question-format.ts";
import {genPlanSections} from "../scripts/resolvers/gen-plan-sections.ts";

/** 折叠空白后再比：散文换行位置变了不代表合同变了。 */
const flat = (s: string): string => s.replace(/\s+/g, " ");

const ctx = (over: Partial<BuildContext> = {}): BuildContext => ({
    skillName: "review",
    tier: 2,
    runtimeRootVar: "${PARAX_ROOT}",
    binDir: "${PARAX_ROOT}/bin/",
    ...over,
});

describe("★ Anti-shortcut：发现必须过 AskUserQuestion", () => {
    /*
     * 拦的是这一种偷懒：查到问题不逐条问用户，直接把结论写进评审记录交差。
     * 三个变体说的是同一件事，各贴各的场景。
     */
    for (const skill of ["review", "plan-eng-review", "plan-review"]) {
        test(`★ ${skill}：有发现就必须走 AskUserQuestion，零发现是唯一旁路`, () => {
            const f = flat(genAntiShortcut(skill));
            expect(f, "没写「发现→裁决必须经过 AskUserQuestion」")
                .toMatch(/path from finding to verdict goes THROUGH AskUserQuestion/);
            expect(f, "没写「零发现是唯一可以不问的路径」")
                .toMatch(/Zero findings in every dimension is the only path/);
        });
    }

    test("★ review/plan-eng-review 版一并禁掉同类偷懒", () => {
        // 删测试凑绿、把检查改窄让它报不了警、没干活就打勾 —— 同一种病的三张脸。
        const f = flat(genAntiShortcut("review"));
        expect(f).toContain("deleting or weakening a test to make the suite green");
        expect(f).toContain("narrowing a check so it can no longer fire");
        expect(f).toContain("marking a box ticked without doing the work behind it");
    });

    test("★ implement 版禁的是写码时的偷懒，不是评审的", () => {
        const f = flat(genAntiShortcut("implement"));
        expect(f).toContain("Don't skip verify before committing");
        expect(f, "没禁「没读测试就说场景覆盖了」")
            .toContain("without reading the test that proves it");
        expect(f, "没禁「没跑真命令就说做完了」")
            .toContain("without running the real test command and seeing the green output");
    });

    test("★ 三个变体确实分了叉，不是同一份文本", () => {
        expect(genAntiShortcut("plan-review")).not.toBe(genAntiShortcut("review"));
        expect(genAntiShortcut("implement")).not.toBe(genAntiShortcut("review"));
    });
});

describe("★ Base branch：不许猜主干名", () => {
    for (const skill of ["review", "codex"]) {
        test(`★ ${skill}：走探测命令，不硬写 main`, () => {
            expect(genBaseBranchDetect(skill)).toContain("bin/parax-base-branch.ts");
        });

        test(`★ ${skill}：写明把 <base> 换成探测结果`, () => {
            // 少了代入规则，后文所有 git diff/merge-base 会拿字面量 <base> 去跑。
            expect(flat(genBaseBranchDetect(skill))).toMatch(/[Ss]ubstitut\w+ the printed `BASE_BRANCH`/);
        });
    }

    test("★ codex 版点明利害：base 解不出，评审门等于白跑", () => {
        expect(flat(genBaseBranchDetect("codex")))
            .toContain("makes `merge-base` empty and the diff, and therefore the review gate, meaningless");
    });

    test("★ 通用版列出探测顺序 —— 顺序变了 diff 基准就变了", () => {
        const f = flat(genBaseBranchDetect("review"));
        expect(f).toContain("the open PR/MR's target branch");
        expect(f).toContain("`origin/main`, `origin/master`");
        expect(f).toContain("it falls back to `main`");
    });
});

describe("★ Prerequisite offer：无人看管的子会话不许被推进交互提问", () => {
    const f = flat(genBenefitsFrom());

    test("★ spawned 会话选 B，并显式压过开场白的提问失败兜底", () => {
        // 那条兜底一旦生效会自动选推荐项(A)，等于把没人看着的子会话推进
        // /plan 的一连串交互提问 —— 它会挂在那里等一个永远不来的回答。
        expect(f, "没写这条覆盖")
            .toContain("this overrides the preamble's AskUserQuestion failure fallback");
        expect(f, "没写 spawned 会话该选 B").toContain("Choose B instead");
    });

    test("★ headless 不另立规矩，照开场白的 BLOCKED 走", () => {
        expect(f).toContain("`headless` follows the preamble's BLOCKED rule");
        expect(f).toContain(
            'must end its final response with: "No plan on branch <branch> — run /plan first, then re-run this skill."',
        );
    });

    test("★ 拒绝过就不再提第二次", () => {
        expect(f).toContain("Do not re-offer later in the session");
    });

    test("★ 内联跑 /plan 时跳过它的开场白与 Next Steps", () => {
        // 不跳开场白＝重复注入；不跳 Next Steps＝被 /plan 的交接带走，回不到本技能。
        expect(f).toContain("skip plan's Preamble block");
        expect(f).toContain("its Next Steps section");
    });

    test("★ 用户中途放弃、没产出计划 → 停，不硬着头皮干", () => {
        expect(f).toContain("without a plan there is nothing for this skill to work on");
    });
});

describe("★ Co-author trailer：署名跟着构建宿主走", () => {
    test("★ codex 宿主署 Codex", () => {
        expect(genCoAuthorTrailer(ctx({hostName: "codex"})))
            .toBe("Co-Authored-By: OpenAI Codex <noreply@openai.com>");
    });

    test("★ 其余（含未声明宿主）署 Claude", () => {
        expect(genCoAuthorTrailer(ctx({hostName: "claude"})))
            .toBe("Co-Authored-By: Claude <noreply@anthropic.com>");
        expect(genCoAuthorTrailer(ctx()), "未声明宿主时按 claude 处理")
            .toBe("Co-Authored-By: Claude <noreply@anthropic.com>");
    });

    /*
     * 这一组守的是「只有一个真相源」。
     *
     * 此前生成器硬写 if/else，而 hosts/claude.ts:48 与 hosts/codex.ts:65 各自也填了
     * coAuthorTrailer —— 两处恰好写得一样，那个字段谁都没消费。改了宿主配置，
     * 产物里的署名不会跟着变，而且没有任何报错。
     */
    test("★ 每个已登记宿主的输出都等于它配置里的那一行", () => {
        for (const host of ALL_HOST_CONFIGS) {
            // 先钉「配置里真有这一行」—— 字段是可选的，漏填时下面那句会拿
            // undefined 去比，两边都 undefined 就假绿了。
            expect(host.coAuthorTrailer, `hosts/${host.name}.ts 没填 coAuthorTrailer`)
                .toBeTruthy();
            expect(
                genCoAuthorTrailer(ctx({hostName: host.name})),
                `${host.name}: 生成器输出与 hosts/${host.name}.ts 的 coAuthorTrailer 不一致 —— ` +
                "两个真相源已经漂了",
            ).toBe(host.coAuthorTrailer!);
        }
    });

    test("★ 宿主配置漏填时报错，不静默署成别人", () => {
        // 把 codex 构建静默署成 Claude，会让那个宿主产出的每一笔提交都归错人。
        const bogus = {...ctx({hostName: "claude"})};
        const saved = ALL_HOST_CONFIGS.find((h) => h.name === "claude")!.coAuthorTrailer;
        try {
            (ALL_HOST_CONFIGS.find((h) => h.name === "claude") as {coAuthorTrailer?: string})
                .coAuthorTrailer = undefined;
            expect(() => genCoAuthorTrailer(bogus)).toThrow(/no coAuthorTrailer/);
        } finally {
            (ALL_HOST_CONFIGS.find((h) => h.name === "claude") as {coAuthorTrailer?: string})
                .coAuthorTrailer = saved;
        }
    });

    test("★ 未知宿主直接报错，不构建成默认产物", () => {
        expect(() => genCoAuthorTrailer(ctx({hostName: "nope"}))).toThrow(/Unknown host/);
    });
});

describe("★ Counter-evidence：搜不到 ≠ 不存在", () => {
    const CONSUMERS = ["plan-review", "plan-eng-review", "plan-case", "implement", "review"];

    test("★ 名单外的技能拿到空串，不是塞一段无关文字", () => {
        expect(genCounterEvidence(ctx({skillName: "ship"}))).toBe("");
        expect(genCounterEvidence(ctx({skillName: "learn"}))).toBe("");
    });

    for (const skill of CONSUMERS) {
        const f = flat(genCounterEvidence(ctx({skillName: skill})));

        test(`★ ${skill}：搜不到先例只标 🟡，绝不写成「查无此法」`, () => {
            // 一次小预算搜索没搜着，不等于世上没有 —— 方案可能新颖、小众、
            // 或者叫法不同，也可能真是凭空造的。两者只能由用户来分。
            expect(f, "没写「不存在证据 ≠ 证据不存在」")
                .toContain("absence is a signal, not a proof");
            expect(f, "没禁「宣称先例不存在」")
                .toContain("Never state that no precedent EXISTS");
        });

        test(`★ ${skill}：每条路径都留痕，跳过也可审计`, () => {
            expect(f).toContain("this step never exits silently");
        });

        test(`★ ${skill}：排在第二意见之前 —— 结果要当弹药用`, () => {
            expect(f).toContain("Run BEFORE the second-opinion step");
        });

        test(`★ ${skill}：搜前先过隐私闸，只用泛化词`, () => {
            expect(f).toContain("no project name, no");
        });

        test(`★ ${skill}：找到的证据仍要按开场白三档分级`, () => {
            // 证伪不替代分级，它是喂给分级的。
            expect(f).toContain("Falsification does not replace the evidence grading");
        });
    }

    test("★ plan-eng-review 给三条独立搜索，且 built-in 排头", () => {
        // built-in 是唯一能砍掉整个实现的一问，压成一条会被稀释。
        const f = flat(genCounterEvidence(ctx({skillName: "plan-eng-review"})));
        expect(f).toContain("Three targeted searches");
        expect(f).toContain("**built-in**");
        expect(f).toContain("that is a **scope reduction** finding");
    });

    test("★ review 证伪的是「要推荐的修法」，不是被审的代码", () => {
        // review 会真动手改；拿一个过时写法去修人家的代码，比不修更糟。
        const f = flat(genCounterEvidence(ctx({skillName: "review"})));
        expect(f).toContain("try to falsify the fix you are about to recommend");
        expect(f).toContain("Recommending a dated pattern is worse than not fixing");
    });
});

describe("规划外部复核：独立性与可用性", () => {
    for (const skill of ["plan", "plan-review", "plan-eng-review"]) {
        const f = flat(genOutsideVoice(ctx({skillName: skill, hostName: "claude"})));

        test(`${skill}：探测按 exitCode 分支，不按 available`, () => {
            expect(f).toContain("parse its JSON `exitCode`");
            expect(f).toContain("Never infer availability from the `available` field alone");
        });

        test(`${skill}：关闭 Codex 仍运行 fresh Claude 子代理`, () => {
            expect(f).toContain("If `disabled`, do not probe or invoke Codex");
            expect(f).toContain("Keep the Claude subagent only");
            expect(f).toContain("Claude subagent (Agent tool, foreground)");
        });

        test(`${skill}：盲审与上下文复核共用完整基础证据，但附加信息不同`, () => {
            expect(f).toContain("planning-voice-");
            expect(f).toContain("-blind-<unique>.md");
            expect(f).toContain("-contextual-<unique>.md");
            expect(f).toContain("copy that marked common-base block byte-for-byte");
            expect(f).toContain("Do not include the blind reviewer's output in the contextual prompt");
            expect(f).toMatch(/primary|plan author|earlier plan-review/i);
        });

        test(`${skill}：题面用 Write 写文件，不走内联 heredoc`, () => {
            expect(f).toContain("Write tool");
            expect(f).toMatch(/NOT an inline heredoc[\s\S]{0,50}shell never interpolates plan content/);
        });

        test(`${skill}：外层超时高于适配器内部时钟`, () => {
            expect(f).toContain("Bash timeout 360000 — above");
        });

        test(`${skill}：外部意见不自动采纳，分歧先呈现`, () => {
            expect(f).toContain("do NOT auto-apply them, even");
            expect(f).toContain("Agreement across blind and contextual review is a complementary signal");
            expect(f).toContain("BEFORE asking anything");
        });
    }

    test("独立评审写台账，plan 不写", () => {
        for (const skill of ["plan-review", "plan-eng-review"]) {
            const output = flat(genOutsideVoice(ctx({skillName: skill, hostName: "claude"})));
            expect(output, `${skill} 少了台账写入`).toContain('"type":"outside-voice"');
            expect(output).toContain('"source":"codex+subagent|codex-only|subagent-only|unavailable"');
        }
        expect(flat(genOutsideVoice(ctx({skillName: "plan", hostName: "claude"}))))
            .not.toContain('"type":"outside-voice"');
    });

    test("independent reviews do not modify plan.md evidence sections", () => {
        const f = flat(genOutsideVoice(ctx({skillName: "plan-review", hostName: "claude"})));
        expect(f).toContain("**No document write.**");
        expect(f).toContain("Do NOT write or edit any `## Independent Review Evidence` section");
    });

    test("plan 不会 Edit 尚未写出的文件", () => {
        const f = flat(genOutsideVoice(ctx({skillName: "plan", hostName: "claude"})));
        expect(f).toContain("Do NOT try to Edit a file that does not exist");
    });
});

describe("★ Ledger write：没写台账 = 这轮评审没发生过", () => {
    for (const skill of ["plan-review", "plan-eng-review"]) {
        const f = flat(genParaxReviewLog(skill));

        test(`★ ${skill}：计划模式下也必须跑`, () => {
            expect(f).toContain("PLAN MODE EXCEPTION — ALWAYS RUN");
        });

        test(`★ ${skill}：下游读的是台账不是报告`, () => {
            expect(f).toContain("an unlogged review equals an un-run review");
        });

        test(`★ ${skill}：写失败重试一次，仍失败要出声`, () => {
            expect(f).toContain("retry once");
            expect(f).toContain("stop and tell user the ledger was not");
        });

        test(`★ ${skill}: CLI validates the planning record basename`, () => {
            expect(f).toContain("requires planning-review records to carry a valid plan basename");
            expect(f).toContain("All substituted fields remain this instruction's job");
            expect(f).not.toContain("plan_body_sha256");
        });

        test(`★ ${skill}：via 省略即独立运行`, () => {
            expect(f).toContain("absence of `via` means standalone");
        });
    }

    test("★ 技术评审多记 critical_gaps，计划评审不记", () => {
        expect(genParaxReviewLog("plan-eng-review")).toContain('"critical_gaps":N');
        expect(genParaxReviewLog("plan-review")).not.toContain('"critical_gaps":N');
    });
});

describe("★ Review report: validated replacement preserves terminal CASE ordering", () => {
    const f = flat(genPlanFileReviewReport());

    test("★ the shared writer owns replacement and ordering", () => {
        expect(f).toContain("parax-plan-artifact.ts report-replace");
        expect(f).toContain("reads and validates the selected plan");
        expect(f).toContain("replaces that one file once");
        expect(f).toContain("preserves an optional terminal `## PARAX CASE REPORT`");
        expect(f).toContain("without CASE, the report remains terminal");
        expect(f).toContain("Never delete, append, or reorder these sections");
    });

    test("★ publication validates the complete plan artifact", () => {
        expect(f).toContain("parax-plan-artifact.ts check");
        expect(f).toContain("If publication fails, leave the selected plan unchanged");
    });

    test("★ 历史数据只能取自台账，不许凭记忆填", () => {
        expect(f).toContain("For prior reviews, use the JSONL fields directly");
    });

    test("★ 遗留决定那行是强制的，且加粗版不算数", () => {
        // 这行是报告的最后一行；写成加粗会让下游的字面匹配落空。
        expect(f).toContain("MANDATORY — never omitted");
        expect(f).toContain("a bolded one does NOT count");
    });

    test("★ 没有计划文件时静默跳过，不是报错", () => {
        expect(f).toContain("skip this section silently — not every review runs against a plan");
    });
});

describe("Plan motivation fields", () => {
    const f = flat(genPlanQuestionFormat());

    test("requires all three fields without re-asking supplied answers", () => {
        expect(f).toContain("The fields are mandatory; three questions are not");
        expect(f).toContain("Do not ask for a field the user has already answered");
        expect(f).toContain("Ask only for fields that are missing, vague, or contradictory");
        expect(f).toContain("one at a time via AskUserQuestion");
    });

    test("pushes a proposed solution back to the underlying problem once", () => {
        expect(f).toContain('That sounds like an approach, not the problem');
    });

    test("records a still-vague field without blocking", () => {
        expect(f).toContain("Still vague → record it for plan.md's Open Questions");
        expect(f).toContain("do not block, continue");
    });

    test("stops when the resolved fields reveal no real problem", () => {
        expect(f).toContain("The resolved fields reveal no real problem → stop, record why");
    });
});

describe("★ Plan sections：模板不是准入校验", () => {
    const f = flat(genPlanSections());

    test("★ 缺一节永远不算「计划损坏」", () => {
        expect(f).toContain('A missing heading is never "structurally broken"');
    });

    test("★ 计划太薄 → 问用户改还是留，绝不替他删", () => {
        expect(f).toContain("do NOT delete it for missing headings");
        expect(f, "没写清未批准草稿的处理")
            .toContain("A user who walks away leaves no final plan; remove the staged file");
        expect(f).not.toContain("staged file and its lock");
    });

    test("★ CASE remains supplementary to the complete plan", () => {
        expect(f).toContain("CASE is not a substitute for a Success Criteria section or any other plan content");
        expect(f).toContain("supplementary product-to-development behavior standards");
        expect(f).toContain("The plan remains the primary requirement");
    });

    test("independent review evidence is conditional and omitted when unavailable", () => {
        expect(f).toContain("do not write an empty one");
    });

    test("★ standalone reviews write the report while autoplan leaves ledger evidence", () => {
        expect(f).toContain("Autoplan logs reviews to the ledger instead");
        expect(f).toContain("the next standalone review rebuilds the report from that ledger");
    });
});

describe("Codex 规划复核与报告字段", () => {
    test("Codex 保留 OUTSIDE_VOICE，但生成 single-host 内容", () => {
        expect(codexHost.suppressedResolvers).not.toContain("OUTSIDE_VOICE");
        const output = genOutsideVoice(ctx({
            skillName: "plan-review",
            hostName: "codex",
        }));
        expect(output).toContain("[external-claude-unavailable]");
        expect(output).toContain("Cross-model: N/A");
        expect(output).toContain("single-host review");
        expect(output).not.toContain("Agent tool");
        expect(output).not.toContain("parax-codex.ts run");
    });

    test("报告的历史行按当前计划 basename 分域", () => {
        expect(flat(genPlanFileReviewReport()), "报告没写按当前计划 basename 分域")
            .toContain("first scope both types to the current plan basename");
    });

    test("only record types that carry unresolved participate in the sum", () => {
        const f = flat(genPlanFileReviewReport());
        expect(f, "the unresolved-carrying record types are not named")
            .toContain("plan-review, plan-design-review, and plan-eng-review");
        expect(f, "没说清其余几类不参与求和").toContain("carry no `unresolved` field");
    });
});
