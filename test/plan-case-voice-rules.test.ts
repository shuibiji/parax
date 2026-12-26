/**
 * @fileoverview 验证规划阶段在三家宿主中的外部审查协议
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import type {BuildContext} from "../scripts/resolvers";
import {
    genPlanningVoicePass,
    genPlanningVoicePreflight,
    type PlanningVoicePhase,
} from "../scripts/resolvers/gen-planning-voice-protocol.ts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {genPlanCaseAdversarialReview} from "../scripts/resolvers/gen-plan-case-adversarial-review.ts";

const ROOT = join(import.meta.dir, "..");
// 单独拦截旧入口，保留 Spec Review 的本机评审
const CODEX_ADAPTER_RUN = /parax-codex\.ts["']?\s+run\b/;
// 提取重定向前的外审参数，逐条核对宿主和预检目标
const AGENT_REVIEW = /parax-agent\.ts["']?\s+([^`\n<]*?\brun\s+review\b[^`\n<]*)/g;
type Host = "claude" | "codex" | "agy";

interface PlanningPhase {
    name: string;
    voicePhase: PlanningVoicePhase;
    output: string;
    challenge: RegExp[];
}

/**
 * 创建指定宿主的构建上下文
 * @param host 宿主名称
 * @param skillName 实际调用生成器的入口名称
 * @returns 构建上下文
 */
function voiceContext(host: Host, skillName: string): BuildContext {
    return {
        skillName,
        tier: 2,
        runtimeRootVar: "${PARAX_ROOT}",
        binDir: "${PARAX_ROOT}/bin/",
        hostName: host,
        model: host,
    };
}

/**
 * 渲染指定宿主的模板文件
 * @param relativePath 模板相对路径
 * @param skill Skill 名称
 * @param host 宿主名称
 * @returns 渲染产物
 */
function renderFile(relativePath: string, skill: string, host: Host): string {
    const template = readFileSync(join(ROOT, relativePath), "utf8");
    return renderTemplate(template, skill, host === "agy" ? {...getHostConfig("claude"), name: host} : getHostConfig(host));
}

/**
 * 渲染指定宿主的模板文本
 * @param template 模板文本
 * @param skill Skill 名称
 * @param host 宿主名称
 * @returns 渲染产物
 */
function renderText(template: string, skill: string, host: Host): string {
    return renderTemplate(template, skill, host === "agy" ? {...getHostConfig("claude"), name: host} : getHostConfig(host));
}

/**
 * 提取两个标记之间的文本
 * @param output 完整文本
 * @param start 起始标记
 * @param end 结束标记
 * @returns 标记之间的文本
 */
function between(output: string, start: string, end: string): string {
    const from = output.indexOf(start);
    const to = output.indexOf(end, from + start.length);
    if (from < 0 || to < 0) {
        throw new Error(`cannot isolate section ${JSON.stringify(start)} → ${JSON.stringify(end)}`);
    }
    return output.slice(from, to);
}

/**
 * 渲染 Autoplan 的指定外部审查阶段
 * @param fragment 阶段片段
 * @param host 宿主名称
 * @returns 阶段产物
 */
function autoplanPhase(fragment: "plan-review" | "eng-review", host: Host): string {
    return renderText(
        `{{AUTOPLAN_VOICE_RULES:setup}}\n{{AUTOPLAN_VOICE_RULES:${fragment}}}\n{{AUTOPLAN_VOICE_RULES:audit}}`,
        "autoplan",
        host,
    );
}

/**
 * 收集指定宿主的规划审查阶段
 * @param host 宿主名称
 * @returns 规划审查阶段
 */
function planningPhases(host: Host): PlanningPhase[] {
    const planReview = renderFile(
        "skills/plan-review/sections/review-sections.md.tmpl",
        "plan-review",
        host,
    );
    const engReview = renderFile(
        "skills/plan-eng-review/sections/review-sections.md.tmpl",
        "plan-eng-review",
        host,
    );
    const planCase = renderFile(
        "skills/plan-case-review/SKILL.md.tmpl",
        "plan-case-review",
        host,
    );

    return [
        {
            name: "standalone plan-review",
            voicePhase: "plan-review",
            output: planReview,
            challenge: [
                /premises stated or assumed\?/i,
                /right problem\?/i,
                /alternatives dismissed too fast\?/i,
                /(?:6|six)-month regret\?/i,
            ],
        },
        {
            name: "standalone plan-eng-review",
            voicePhase: "plan-eng-review",
            output: engReview,
            challenge: [
                /architecture sound\?/i,
                /coupling\?/i,
                /edge\/error paths\?/i,
                /test gaps\?/i,
                /security surface\?/i,
                /hidden complexity\?/i,
            ],
        },
        {
            name: "plan-case-review",
            voicePhase: "plan-case-review",
            output: between(planCase, "Run this Case challenge", "Retain the actual opinions, sources"),
            challenge: [
                /Does every Then make a testable claim\?/i,
                /Does every scenario faithfully express\s+a requirement from the plan doc\?/i,
                /Are there gaps a fresh reader would spot\?/i,
            ],
        },
        {
            name: "autoplan plan-review",
            voicePhase: "plan-review",
            output: autoplanPhase("plan-review", host),
            challenge: [
                /premises stated or assumed\?/i,
                /right problem\?/i,
                /alternatives dismissed too fast\?/i,
                /(?:6|six)-month regret\?/i,
            ],
        },
        {
            name: "autoplan plan-eng-review",
            voicePhase: "plan-eng-review",
            output: autoplanPhase("eng-review", host),
            challenge: [
                /architecture sound\?/i,
                /coupling\?/i,
                /edge\/error paths\?/i,
                /test gaps\?/i,
                /security surface\?/i,
                /hidden complexity\?/i,
            ],
        },
    ];
}

/**
 * 查找缺失的审查问题
 * @param output 阶段产物
 * @param challenge 必需问题
 * @returns 缺失问题
 */
function missingChallenge(output: string, challenge: RegExp[]): string[] {
    return challenge.filter((pattern) => !pattern.test(output)).map((pattern) => pattern.source);
}

/**
 * 检查 Claude 宿主的双声协议缺口
 * @param output 阶段产物
 * @returns 协议缺口
 */
function claudeProtocolGaps(output: string): string[] {
    const gaps: string[] = [];
    /**
     * 登记缺失的协议条件
     * @param name 条件名称
     * @param present 条件是否存在
     */
    const requires = (name: string, present: boolean): void => {
        if (!present) {
            gaps.push(name);
        }
    };

    requires("foreground Claude subagent", output.includes("Claude subagent (Agent tool, foreground)"));
    const blind = output.indexOf("blind reviewer as a Claude subagent");
    const hardGate = output.indexOf("Do not write or prepare the contextual prompt", blind);
    const contextual = output.indexOf("When preflight made the external reviewer available, write", hardGate);
    const run = output.indexOf("feed stdin from the contextual prompt", contextual);
    requires(
        "blind Claude before contextual external review",
        blind >= 0 && hardGate > blind && contextual > hardGate && run > contextual,
    );
    requires("blind prompt filename", /planning-voice-[\w-]+-blind-<unique>\.md/.test(output));
    requires("contextual prompt filename", /planning-voice-[\w-]+-contextual-<unique>\.md/.test(output));
    requires("common base start marker", output.includes("<!-- parax-common-base:start -->"));
    requires("common base end marker", output.includes("<!-- parax-common-base:end -->"));
    requires(
        "prompt directory prepared",
        output.includes('mkdir -p "${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"'),
    );
    requires(
        "subagent reads the blind file in full",
        /blind-prompt path[\s\S]{0,100}read that file in full/i.test(output),
    );
    requires(
        "external reviewer reads contextual file",
        /feed stdin from the contextual prompt/i.test(output),
    );
    requires(
        "common base copied exactly",
        output.includes("copy that marked common-base block byte-for-byte"),
    );
    requires(
        "blind output excluded from contextual prompt",
        output.includes("Do not include the blind reviewer's output in the contextual prompt"),
    );
    requires(
        "synthesis acknowledges context asymmetry",
        output.includes("intentionally different context"),
    );
    requires("external-disabled label", output.includes("[external-disabled]"));
    requires("external-unavailable label", output.includes("[external-unavailable]"));
    requires("subagent-unavailable label", output.includes("[subagent-unavailable]"));
    requires("both-voices-unavailable label", output.includes("[outside-voices-unavailable]"));
    for (const source of ["<agent>+subagent", "<agent>-only", "subagent-only", "unavailable"]) {
        requires(`source ${source}`, output.includes(source));
    }
    requires(
        "single voice has no consensus counts",
        /consensus is N\/A[\s\S]{0,120}(?:both counts|consensus counts) are zero/i.test(output),
    );
    requires("not one-or-the-other", !output.includes("Choose one voice (run only one)"));
    requires("not Codex-first fallback", !output.includes("Codex first, Claude sub-agent fallback"));
    requires(
        "external review disabled keeps Claude",
        /disabled[\s\S]{0,180}Claude subagent only/i.test(output),
    );
    requires(
        "subagent failure keeps external review",
        /Claude subagent[\s\S]{0,100}(?:fail|timeout)[\s\S]{0,100}source: <agent>-only/i.test(output),
    );
    return gaps;
}

/**
 * 核对非 Claude 宿主的外审路径和本家派发
 * @param output 阶段产物
 * @param host 当前宿主
 */
function protocolGaps(output: string, host: "codex" | "agy"): string[] {
    const gaps: string[] = [];
    const review = `--host ${host} run review --agent "$REVIEW_AGENT"`;
    for (const text of [`--host ${host} preflight`, review,
        host === "agy" ? "invoke_subagent" : 'spawn_agent with fork_turns: "none"',
        "source: <agent>-only", "`agent` as `REVIEW_AGENT`", "source: subagent-only"]) {
        if (!output.includes(text)) {
            gaps.push(text);
        }
    }
    for (const [, args] of output.matchAll(AGENT_REVIEW)) {
        if (args!.trim() !== review) {
            gaps.push("review must use the current host and preflight agent");
        }
    }
    if (CODEX_ADAPTER_RUN.test(output)) {
        gaps.push("no local Codex adapter dispatch");
    }
    return gaps;
}

const claudePhases = planningPhases("claude");


describe("planning outside-voice protocol", () => {
    for (const phase of claudePhases) {
        test(`Claude: ${phase.name} uses its own review protocol`, () => {
            const context = voiceContext("claude", phase.name.startsWith("autoplan ") ? "autoplan" : phase.voicePhase);
            if (phase.name === "standalone plan-review") {
                expect(phase.output).toContain("Only if the external reviewer is unavailable or its attempt fails");
                expect(phase.output).toContain("Do not dispatch Claude after a usable external result");
            } else if (phase.name === "standalone plan-eng-review") {
                expect(phase.output).toContain("Only if the external reviewer is unavailable or its attempt fails");
                expect(phase.output).toContain("Do not dispatch Claude after a usable external result");
                expect(phase.output).not.toContain("perspective: blind");
            } else {
                expect(claudeProtocolGaps(phase.output)).toEqual([]);
            }
            expect(phase.output).toContain(genPlanningVoicePreflight(context));
            expect(phase.output).toContain(genPlanningVoicePass(context, phase.voicePhase));
        });

        test(`Claude: ${phase.name} keeps its own challenge`, () => {
            expect(missingChallenge(phase.output, phase.challenge)).toEqual([]);
        });
    }

    test("a published quoted adapter invocation breaks the external target contract", () => {
        const command = 'bun "${PARAX_ROOT}/bin/parax-codex.ts" run review';
        const claude = autoplanPhase("eng-review", "claude");
        const codex = autoplanPhase("eng-review", "codex");
        expect(claude).toContain('parax-agent.ts" --host claude run review --agent "$REVIEW_AGENT"');
        expect(protocolGaps(codex, "codex")).toEqual([]);
        expect(protocolGaps(`${codex}\n${command}`, "codex")).toEqual(["no local Codex adapter dispatch"]);
    });

    test.each(["codex", "agy"] as const)("%s rejects a review pinned to the host alongside the preflight target", (host) => {
        const output = autoplanPhase("eng-review", host);
        const command = `bun "\${PARAX_ROOT}/bin/parax-agent.ts" --host ${host} run review --agent ${host}`;
        expect(protocolGaps(`${output}\n${command}`, host)).toEqual(["review must use the current host and preflight agent"]);
    });

    for (const host of ["claude", "codex", "agy"] as const) {
        if (host !== "claude") {
            for (const phase of planningPhases(host)) {
                test(`${host}: ${phase.name} uses native dispatch and one external target`, () => {
                    const context = voiceContext(host, phase.name.startsWith("autoplan ") ? "autoplan" : phase.voicePhase);
                    const single = phase.name.startsWith("standalone ");
                    expect(protocolGaps(phase.output, host)).toEqual([]);
                    expect(phase.output).not.toContain("[external-claude-unavailable]");
                    expect(phase.output).not.toContain("Agent tool");
                    expect(phase.output).toContain(genPlanningVoicePreflight(context));
                    expect(phase.output).toContain(genPlanningVoicePass(context, phase.voicePhase));
                    expect(phase.output.includes("perspective: blind")).toBe(!single);
                    expect(phase.output.includes("perspective: contextual")).toBe(!single);
                });
                test(`${host}: ${phase.name} retains every challenge`, () => {
                    expect(missingChallenge(phase.output, phase.challenge)).toEqual([]);
                });
            }
        }
        test(`${host}: Case reuses Autoplan preflight and keeps standalone preflight before its challenge`, () => {
            const context = voiceContext(host, "plan-case-review");
            const output = genPlanCaseAdversarialReview(context);
            expect(output.replace(/\s+/g, " ")).toContain("Under Autoplan, reuse this run's preflight result and go directly to the phase challenge.");
            const preflight = genPlanningVoicePreflight(context);
            const pass = genPlanningVoicePass(context, "plan-case-review");
            expect(output).toContain(`${preflight}\n\n${pass}`);
        });

        test(`${host}: Autoplan completes inline Case before Engineering`, () => {
            const output = renderFile("skills/autoplan/SKILL.md.tmpl", "autoplan", host);
            const phase = between(output, "## Phase 2.5 — plan-case-review", "## Phase 3 — plan-eng-review");
            expect(phase).toContain("Run the complete Plan Case Review in its inline mode");
            expect(phase).toContain("Case handed the verified CASE, findings, task input and review limits to Engineering");
        });
    }
});
