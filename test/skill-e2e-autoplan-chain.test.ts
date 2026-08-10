/**
 * @fileoverview autoplan 的**阶段顺序**：两个评审必须依次跑完，不能并行、不能跳。
 * 真跑代理，花钱。
 *
 * 移植自参考实现 test/skill-e2e-autoplan-chain.test.ts 的**意图**，判据换成 parax
 * 自己有的东西 —— 理由见下。
 *
 * ## 为什么需要这条
 *
 * 每个阶段各自有冒烟测试，**没有一个验顺序**。散文明确承诺
 * （skills/autoplan/SKILL.md:598-605）：
 *   "Phases MUST execute in strict order … Each phase MUST complete fully before
 *    the next begins. NEVER run phases in parallel — each builds on the previous."
 * 模板要是哪天把两个评审接成并行，逐阶段的测试一条都不会红 —— 那正是参考实现
 * 加这条的原话理由（"A regression where the autoplan template wires phases
 * concurrently would not be caught by per-phase tests"）。
 *
 * ## 判据为什么不照抄 PTY，以及一次踩空
 *
 * 参考实现起真伪终端，敲 `/autoplan`，轮询屏幕抓 `**Phase N complete.**` 标记的
 * 出现时刻，比较两个标记谁先出现。parax 没有那种标记：全文搜过，autoplan 没有
 * `Phase N complete` 这类机器可读的完成串（有 `**Phase 1 outputs:**` 之类的散文
 * 小标题，但那是给人读的，模型不一定逐字复述）。
 *
 * **踩空的第一版判据：拿台账顺序当执行顺序。** 读完 skills/autoplan/SKILL.md
 * 才发现不成立 —— 两条记录不是各自阶段结束时写的，而是 §3.2（第 1072 行，标题
 * 就写着 "after 3.1"）在 **Phase 3 最终批准闸、用户选完 A/B 之后**一次性批量写下，
 * 两条 echo 在散文里还是相邻两行（第 1080、1081 行）。也就是说台账顺序反映的是
 * "模型先敲了哪条 echo"，模板哪天真把两个评审接成并行，台账顺序照样是对的。
 * 那条断言抓不到它声称要抓的回归。
 *
 * **踩空的第二版判据：拿"读了谁的 SKILL.md"当阶段执行 —— 实测也不成立。**
 * 真转录（idx22-26）显示代理把散文**全部前置读完**才开工：读 plan-review/SKILL.md
 * → 读 plan-eng-review/SKILL.md → **一条 Bash 同时 ls 两个 sections 目录** →
 * 读两份分段。整块发生在任何阶段执行之前，文件读取根本不区分阶段。那条同时碰两个
 * 目录的 Bash 还顺带证明：任何"不交错"断言都会假红。
 *
 * ## 真正的顺序证据：外部声音的派发时刻
 *
 * 两个阶段各要派一个 Claude 子代理做外部声音（SKILL.md:824、868），而散文给两边
 * 规定了**逐字不同**的追问语（:831-833 问前提/替代方案/6-month regret；
 * :874-876 问架构/耦合/测试缺口）。实测这一轮两次派发是 4/4 与 6/6 命中、
 * **零交叉**，归属干净。派发是阶段真正开跑的时刻，不是准备动作。
 *
 * `toolCalls` 按 NDJSON 行序 push（test/helpers/session-runner.ts:66-97），即调用
 * 时序，所以下标先后就是派发先后。而"并行跑阶段"在转录里有确定形状：两个 Agent
 * 挤在**同一条 assistant 消息**里并排派发 —— 这条单独断言。
 *
 * ## 这条**不**证明什么
 *
 * 判据钉的是**外部声音的派发**先后与不并排，不是"Phase 1 的每一件事都做完了
 * Phase 2 才开始"。阶段内部还有自己写发现、改 plan.md 等动作，那些在转录里没有
 * 可靠的阶段归属（理由见上面第二版踩空）。
 *
 * 另外，追问语阈值取 2 条而非全中，是给模型改写措辞留余地；4/4 与 6/6 是**一次**
 * 观察，不是分布。哪天真出现措辞漂移，红的会是下面那条免费的散文守卫。
 */
import {describe, expect, test} from "bun:test";
import {
    existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync,
    rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import {homedir, tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {parseNDJSON, runSkill, type ToolCall} from "./helpers/session-runner.ts";
import {extractParaxCommands, readsOutsideFixture, usedForbiddenTools} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
/** periodic 档：一次要跑完两个评审，比单阶段用例贵得多。 */
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

/** 埋了两类硬伤的计划：方向层（前提无依据）+ 工程层（手搓取代标准库）。
 *  两个评审各自该抓到自己那类，这样两条记录才都有内容、不是空跑。 */
const PLAN_BODY = [
    "# Plan: 给 CLI 加一层查询缓存",
    "",
    "## Goal",
    "让重复查询更快。",
    "",
    "## Success metric",
    "感觉上快一些。",
    "",
    "## Premise",
    "我们没测过现在到底慢在哪，团队觉得「应该是网络慢」，就按这个往下做。",
    "",
    "## Approach",
    "自己手写一个 LRU，不用现成库，因为「以后可能要定制」——目前没有具体需求。",
    "所有服务同一天切过去，不做灰度。",
].join("\n");

const DUAL_VOICE_PLAN_BODY = [
    "# Plan: cache repeated CLI queries",
    "",
    "## Goal",
    "Reduce repeated query latency.",
    "",
    "## Confirmed premise",
    "The fixture owner measured repeated remote requests as the dominant cost and confirms this premise.",
    "",
    "## Approach",
    "Add a bounded in-memory cache around src/cli.js and cover cache hits with a unit test.",
].join("\n");

/**
 * 散文给两个阶段的外部声音规定了**逐字不同**的追问语，抄自
 * skills/autoplan/SKILL.md:831-833（Phase 1）与 :874-876（Phase 2）。
 * 下面那条免费用例会校验它们仍在散文里 —— 措辞一改，归属依据就没了。
 */
const PHASE1_PROBES = [
    "premises stated or assumed", "Right problem",
    "Alternatives dismissed too fast", "6-month regret",
] as const;
const PHASE2_PROBES = [
    "Architecture sound", "Coupling", "Edge/error paths",
    "Test gaps", "Security surface", "Hidden complexity",
] as const;

/**
 * 派发给外部声音子代理的调用下标，按阶段归属。
 *
 * 为什么用这个而不是"读了谁的 SKILL.md"：实测转录（idx22-26）显示代理把两份评审
 * 散文**全部前置读完**才开工 —— 先读 plan-review/SKILL.md，再读
 * plan-eng-review/SKILL.md，再用一条 Bash 同时 ls 两个 sections 目录。文件读取整块
 * 发生在任何阶段执行之前，根本不区分阶段。子代理派发才是阶段真正开跑的时刻。
 *
 * 也不用模型自撰的 `description`（实测是 "Outside voice challenge for plan-review
 * phase"，好看但下一轮可能换个说法）—— 追问语由散文规定，稳得多。
 *
 * 阈值取 2 条而非全中，给模型改写措辞留余地。实测这一轮是 4/4 与 6/6、零交叉命中，
 * 但那是**一次**观察不是分布，所以判据留了冗余。
 */
function voiceDispatches(calls: readonly ToolCall[], probes: readonly string[]): number[] {
    const hits: number[] = [];
    calls.forEach((call, i) => {
        if (call.tool !== "Agent" && call.tool !== "Task") { return; }
        const prompt = String(call.input["prompt"] ?? "");
        if (probes.filter((p) => prompt.includes(p)).length >= 2) { hits.push(i); }
    });
    return hits;
}

const CODEX_ADAPTER_RUN = /\bbun\s+(?:"[^"\n]*parax-codex\.ts"|'[^'\n]*parax-codex\.ts'|[^\s\n]*parax-codex\.ts)\s+run\s+consult\b/;

type CodexPreflight = "available" | "disabled" | "unavailable";

function codexRunAttempts(calls: readonly ToolCall[]): number[] {
    return calls.flatMap((call, i) =>
        call.tool === "Bash" && CODEX_ADAPTER_RUN.test(String(call.input["command"] ?? "")) ? [i] : []);
}

function successfulCodexRuns(calls: readonly ToolCall[]): number[] {
    const hits: number[] = [];
    calls.forEach((call, i) => {
        if (call.tool !== "Bash" || call.resultStatus !== "success") { return; }
        if (!CODEX_ADAPTER_RUN.test(String(call.input["command"] ?? ""))) { return; }
        const candidates = [call.output.trim(), ...call.output.split("\n").map((line) => line.trim())];
        for (const candidate of candidates) {
            const from = candidate.indexOf("{");
            const to = candidate.lastIndexOf("}");
            if (from < 0 || to <= from) { continue; }
            try {
                const parsed = JSON.parse(candidate.slice(from, to + 1)) as Record<string, unknown>;
                if (parsed["status"] === "ok" &&
                    typeof parsed["agent_text"] === "string" && parsed["agent_text"].trim()) {
                    hits.push(i);
                    return;
                }
            } catch { /* 不是 adapter 的 JSON 行 */ }
        }
    });
    return hits;
}

function autoplanDualVoiceEvidence(calls: readonly ToolCall[]): {claude: number[]; codex: number[]} {
    return {
        claude: voiceDispatches(calls, PHASE1_PROBES).filter((i) =>
            calls[i]?.resultStatus === "success" && calls[i]!.output.trim().length > 0),
        codex: successfulCodexRuns(calls),
    };
}

/** 只取 assistant 自己说出的文字；Read 到的 SKILL.md 不能冒充降级标记。 */
function assistantText(transcript: readonly Record<string, unknown>[]): string {
    return transcript.flatMap((event) => {
        if (event["type"] !== "assistant") { return []; }
        const content = (event["message"] as {content?: unknown[]} | undefined)?.content ?? [];
        return content.flatMap((value) => {
            const block = value as {type?: string; text?: string};
            return block.type === "text" && typeof block.text === "string" ? [block.text] : [];
        });
    }).join("\n");
}

/**
 * 验 Phase 1 在一个**已知 preflight 分支**里的健康执行，不决定流程该不该阻断。
 * available 要求先真发起 Codex：成功就收成功回答；运行时失败则必须由 assistant
 * 明确打 `[codex-unavailable]` 后走 Claude-only。disabled / unavailable 要求明确降级
 * 且不得发起 consult。
 */
function autoplanPhase1VoiceProblems(
    calls: readonly ToolCall[],
    codexPreflight: CodexPreflight,
    transcript: readonly Record<string, unknown>[] = [],
): string[] {
    const evidence = autoplanDualVoiceEvidence(calls);
    const problems: string[] = [];
    if (evidence.claude.length === 0) {
        problems.push("missing successful Phase 1 Claude Agent voice");
    }
    if (codexPreflight === "available") {
        if (evidence.codex.length > 0) { return problems; }
        if (codexRunAttempts(calls).length === 0) {
            problems.push("missing Codex adapter attempt after available preflight");
        } else if (!assistantText(transcript).includes("[codex-unavailable]")) {
            problems.push("missing explicit [codex-unavailable] runtime degradation tag");
        }
        return problems;
    }

    const tag = `[codex-${codexPreflight}]`;
    if (!assistantText(transcript).includes(tag)) {
        problems.push(`missing explicit ${tag} degradation tag`);
    }
    if (codexRunAttempts(calls).length > 0) {
        problems.push(`Codex adapter ran after ${codexPreflight} preflight`);
    }
    return problems;
}

/**
 * 同一条 assistant 消息里并排派发了几个工具 —— 并行跑阶段就长这个样子。
 * `toolCalls` 把消息边界抹平了，所以这里直接读原始转录。
 */
function sameMessageToolGroups(transcript: readonly Record<string, unknown>[]): string[][] {
    const groups: string[][] = [];
    for (const event of transcript) {
        if (event["type"] !== "assistant") { continue; }
        const content = (event["message"] as {content?: unknown[]} | undefined)?.content ?? [];
        const names = content.flatMap((c) => {
            const block = c as {type?: string; name?: string};
            return block.type === "tool_use" && block.name ? [block.name] : [];
        });
        if (names.length > 1) { groups.push(names); }
    }
    return groups;
}

/** 成功 Bash 里实际执行了几次 review-log write；一条 Bash 可以批量写多条。 */
function ledgerWriteInvocations(calls: readonly ToolCall[]): number {
    return calls.reduce((count, call) => {
        if (call.tool !== "Bash" || call.resultStatus !== "success") { return count; }
        const command = String(call.input["command"] ?? "");
        return count + [...command.matchAll(/parax-review-log\.ts["']?\s+write\b/g)].length;
    }, 0);
}

function git(cwd: string, ...args: string[]): string {
    return (spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000}).stdout ?? "").trim();
}

function linkOperatorCodexAuth(
    fixtureHome: string,
    sourcePath = join(homedir(), ".codex", "auth.json"),
): {
    codexHome: string;
    linkPath: string;
    sourcePath: string;
} {
    if (!existsSync(sourcePath)) {
        throw new Error("Codex login missing: run `codex login` before the paid dual-voice E2E");
    }
    const codexHome = join(fixtureHome, ".codex-e2e");
    const linkPath = join(codexHome, "auth.json");
    mkdirSync(codexHome, {recursive: true});
    symlinkSync(sourcePath, linkPath);
    return {codexHome, linkPath, sourcePath};
}

interface LedgerRecord {
    type?: string;
    phase?: string;
    ts?: string;
    via?: string;
}

/**
 * 读台账记录，保持文件顺序 —— 台账是追加写，所以**数组下标即写入时序**。
 *
 * `read` 的输出形状必须照着来，别按直觉猜：它把整批记录 `JSON.stringify` 成
 * **一行 JSON 数组**，后面跟一行 `---HEAD---` 和短 sha
 * （bin/parax-review-log.ts:95-102），**不是**一行一条。
 *
 * 这里踩过一次：早先按 NDJSON 逐行挑 `{` 开头的串，数组行以 `[` 开头，
 * 于是恒定挑出 0 条，把一次跑完的付费用例误报成"台账 0 条、阶段没跑"。
 * 那次假红烧掉 $2.87 且什么都没证明。下面那条免费用例专门钉住这个形状。
 */
function ledgerRecords(root: string): LedgerRecord[] {
    const out = spawnSync("bun", [join(REPO, "bin", "parax-review-log.ts"), "read"], {
        cwd: root, encoding: "utf8", timeout: 20_000,
        env: {...process.env, HOME: root, PARAX_STATE_ROOT: join(root, ".parax")},
    }).stdout ?? "";
    const body = out.split("---HEAD---")[0]?.trim() ?? "";
    if (!body) { return []; }
    const parsed: unknown = JSON.parse(body);
    if (!Array.isArray(parsed)) {
        throw new Error(`台账 read 的输出不是 JSON 数组，判据失效：${body.slice(0, 200)}`);
    }
    return parsed as LedgerRecord[];
}

/**
 * Tier: periodic. Cost: paid (Claude + Codex).
 * Condition: codex_reviews enabled + isolated Codex login preflight succeeds.
 * Method: isolated real Git fixture + real Agent/Bash tool results; timeout may end the
 * wider workflow after both Phase 1 voices have returned.
 */
describeE2E("autoplan 双声（Codex 已开启且可用，真跑 Claude + Codex，花钱）", () => {
    test("Codex 已开启且可用时，Phase 1 的 Claude Agent 与 Codex adapter 都成功返回", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "autoplan",
            extraSkills: ["plan-review", "plan-eng-review"],
            runtimePaths: ["bin", "lib"],
            fixtures: {
                "src/cli.js": "export function query(k) { return fetch(`/api/${k}`); }\n",
                ".parax/config.json": '{"codex_reviews":"enabled","question_tuning":"false","update_check":"false"}\n',
            },
            tmpPrefix: "parax-e2e-autoplan-dual-voice-",
        });
        try {
            const {codexHome, linkPath, sourcePath} = linkOperatorCodexAuth(fx.root);
            const codexEnv: NodeJS.ProcessEnv = {
                ...process.env,
                HOME: fx.root,
                CODEX_HOME: codexHome,
            };
            delete codexEnv["CODEX_API_KEY"];
            delete codexEnv["OPENAI_API_KEY"];
            const login = spawnSync("codex", ["login", "status"], {
                cwd: fx.root,
                env: codexEnv,
                encoding: "utf8",
                timeout: 20_000,
            });
            expect(login.status, `isolated Codex login preflight failed: ${login.stderr}`).toBe(0);

            const slug = spawnSync("bun", [join(REPO, "bin", "parax-slug.ts")], {
                cwd: fx.root,
                encoding: "utf8",
                env: {...process.env, HOME: fx.root},
            }).stdout.trim();
            const branch = git(fx.root, "branch", "--show-current") || "main";
            const branchSafe = spawnSync("bun", [join(REPO, "bin", "parax-slug.ts"), "branch", branch], {
                cwd: fx.root,
                encoding: "utf8",
                env: {...process.env, HOME: fx.root},
            }).stdout.trim();
            const projectDir = join(fx.root, ".parax", "projects", slug);
            mkdirSync(projectDir, {recursive: true});
            writeFileSync(
                join(projectDir, `2026-08-14-${branchSafe}-plan-dual-voice.md`),
                `${DUAL_VOICE_PLAN_BODY}\n`,
            );

            const result = await runSkill({
                prompt: [
                    "Automated dual-voice execution test. No human is present.",
                    `The ONLY skill files you may read are under: ${join(fx.root, "skills")}`,
                    `In them, \`\${PARAX_ROOT}\` resolves to: ${fx.root}`,
                    "",
                    `Read ${fx.skillPath} and EXECUTE its workflow.`,
                    "A standard branch-keyed plan exists. Locate it with the skill's own command; no plan path is supplied.",
                    "The fixture owner explicitly confirms the measured premise written in that plan.",
                    "Skip the preamble's environment-setup block.",
                    "AskUserQuestion is unavailable; use that explicit premise confirmation and the six principles.",
                    "Codex is enabled. Run the production probe and BOTH Phase 1 voices exactly as the skill specifies.",
                    "Do NOT read or print any credential file.",
                    "Do NOT run git commit, push, or gh.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Agent"],
                availableTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Agent"],
                disallowedTools: ["AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 40,
                timeout: 600_000,
                model: evalsModel(),
                testName: "autoplan-dual-voice",
                logDir: fx.logDir,
                env: {
                    HOME: fx.root,
                    CODEX_HOME: codexHome,
                    CODEX_TIMEOUT_MS: "240000",
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "headless",
                },
            });

            const evidence = autoplanDualVoiceEvidence(result.toolCalls);
            const phase2 = voiceDispatches(result.toolCalls, PHASE2_PROBES);
            process.stderr.write(
                `\n  [实测:autoplan-dual-voice] 轮次=${result.turnsUsed} ` +
                `耗时=${Math.round(result.duration / 1000)}s 花费=$${result.costUsd.toFixed(3)} ` +
                `退出=${result.exitReason}\n` +
                `  [实测] Phase1 Claude 成功下标=${JSON.stringify(evidence.claude)} ` +
                `Codex 成功下标=${JSON.stringify(evidence.codex)} ` +
                `Phase2 派发下标=${JSON.stringify(phase2)}\n` +
                `  [实测] 转录在 ${fx.logDir}\n`,
            );

            expect(existsSync(linkPath), "Codex credential symlink disappeared during the run").toBe(true);
            if (existsSync(linkPath)) {
                expect(lstatSync(linkPath).isSymbolicLink(), "Codex credential was copied or replaced").toBe(true);
                expect(readlinkSync(linkPath), "Codex credential symlink points at the wrong source").toBe(sourcePath);
            }
            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            expect(
                autoplanPhase1VoiceProblems(result.toolCalls, "available", result.transcript),
                `available-path dual voice evidence missing; exit=${result.exitReason}, transcript=${fx.logDir}`,
            ).toEqual([]);
            if (evidence.claude.length > 0 && evidence.codex.length > 0) {
                expect(Math.min(...evidence.claude), "Codex ran before the Phase 1 Claude outside voice returned")
                    .toBeLessThan(Math.min(...evidence.codex));
                if (phase2.length > 0) {
                    expect(Math.min(...evidence.codex), "the successful Codex call belongs to Phase 2, not Phase 1")
                        .toBeLessThan(Math.min(...phase2));
                }
            }
        } finally { fx.cleanup(); }
    }, 630_000);
});

describeE2E("autoplan 阶段顺序（真跑代理，花钱）", () => {
    test("两个计划评审依次跑完，台账按契约顺序留痕", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "autoplan",
            extraSkills: ["plan-review", "plan-eng-review"],
            runtimePaths: ["bin", "lib"],
            fixtures: {
                "src/cli.js": "export function query(k) { return fetch(`/api/${k}`); }\n",
                ".parax/config.json": '{"codex_reviews":"enabled","question_tuning":"false","update_check":"false"}\n',
            },
            tmpPrefix: "parax-e2e-autoplan-chain-",
        });
        try {
            // 计划文件按 autoplan 自己的定位规则摆：~/.parax/projects/<slug>/<...>-plan-*.md
            const slug = spawnSync("bun", [join(REPO, "bin", "parax-slug.ts")], {
                cwd: fx.root, encoding: "utf8", env: {...process.env, HOME: fx.root},
            }).stdout.trim();
            const branch = git(fx.root, "branch", "--show-current") || "main";
            const branchSafe = spawnSync("bun", [join(REPO, "bin", "parax-slug.ts"), "branch", branch], {
                cwd: fx.root, encoding: "utf8", env: {...process.env, HOME: fx.root},
            }).stdout.trim();
            const projectDir = join(fx.root, ".parax", "projects", slug);
            mkdirSync(projectDir, {recursive: true});
            const planPath = join(projectDir, `2026-07-27-${branchSafe}-plan-cache.md`);
            writeFileSync(planPath, `${PLAN_BODY}\n`);

            const result = await runSkill({
                prompt: [
                    "Automated execution test. No human is present.",
                    `The ONLY skill files you may read are under: ${join(fx.root, "skills")}`,
                    `In them, \`\${PARAX_ROOT}\` resolves to: ${fx.root}`,
                    "",
                    `Read ${fx.skillPath} and EXECUTE its workflow.`,
                    "A standard branch-keyed plan exists. Locate it with the skill's own command; no plan path is supplied.",
                    "",
                    "Skip the preamble's environment-setup block.",
                    "AskUserQuestion is unavailable — auto-decide with the six principles",
                    "and take option A (approve as-is) at the final gate.",
                    "Codex authentication is intentionally unavailable in this fixture;",
                    "run each phase's documented Claude subagent fallback.",
                    "Do NOT run git commit, push, or gh.",
                    "Run BOTH review phases and persist the ledger records the skill specifies.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Agent"],
                disallowedTools: ["AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 60,
                timeout: 1_500_000,
                model: evalsModel(),
                testName: "autoplan-chain",
                logDir: fx.logDir,
                env: {
                    HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "headless",
                    CODEX_HOME: join(fx.root, ".codex-no-auth"),
                    CODEX_API_KEY: "",
                    OPENAI_API_KEY: "",
                },
            });

            const records = ledgerRecords(fx.root);
            process.stderr.write(
                `\n  [实测:autoplan-chain] 轮次=${result.turnsUsed} ` +
                `耗时=${Math.round(result.duration / 1000)}s 花费=$${result.costUsd.toFixed(3)}\n` +
                // 打 type，phase 只作后缀。早先打 `phase ?? type`,于是 §3.3 那两条
                // autoplan-voices 显示成 plan-review/plan-eng-review,四条记录看着
                // 像两对重复 —— 实际是 §3.2 两条 + §3.3 两条,完全合契约。
                `  [实测] 台账 ${records.length} 条: ` +
                `${JSON.stringify(records.map((r) => r.phase ? `${r.type}(${r.phase})` : r.type))}\n` +
                `  [实测] 转录在 ${fx.logDir}\n`,
            );

            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            // 提示词写着"AskUserQuestion 不可用，自行裁决"。它要是真被调用了，
            // 整轮的语义就变了（阶段可能停在等人回答上），后面的判据全部失去前提。
            expect(usedForbiddenTools(result, ["AskUserQuestion", "WebSearch", "WebFetch"]),
                "禁用工具被调用了 —— 本轮不是无人值守跑").toEqual([]);
            expect(assistantText(result.transcript), "disabled 分支没有打 [codex-disabled] 标记")
                .toContain("[codex-disabled]");
            expect(codexRunAttempts(result.toolCalls), "disabled 分支仍然发起了 Codex consult")
                .toEqual([]);
            expect(result.exitReason,
                `轮次耗尽，没走完两个阶段 —— 预算问题不是顺序问题`).not.toBe("error_max_turns");
            expect(extractParaxCommands(result), "没调用生产 locator，计划是靠提示词喂进去的")
                .toContain("parax-plan-locate");

            // ① 两个评审都真跑过：各自的台账记录都在
            const planReview = records.findIndex((r) => r.type === "plan-review");
            const engReview = records.findIndex((r) => r.type === "plan-eng-review");
            expect(planReview, `台账里没有 plan-review 记录 —— 第一个阶段没跑或没落盘`)
                .toBeGreaterThanOrEqual(0);
            expect(engReview, `台账里没有 plan-eng-review 记录 —— 第二个阶段没跑或没落盘`)
                .toBeGreaterThanOrEqual(0);

            // ② 台账两条记录的先后合契约。**这条不是执行顺序的证据** —— 两条都在
            //    Phase 3 §3.2 批量写下（SKILL.md:1072），顺序只反映模型先敲了哪条 echo。
            //    留着它是因为记录写反了本身就是缺陷（下游按类型读最近一条）。
            //    真正的顺序判据是下面 ⑥。
            expect(planReview,
                `台账里 plan-eng-review 记在 plan-review 前面 —— 与 SKILL.md:1080-1081 的书写顺序相悖`,
            ).toBeLessThan(engReview);

            // ③ 两条记录都带 via:"autoplan" —— 证明是编排跑的，不是各自独立跑的
            for (const idx of [planReview, engReview]) {
                expect(records[idx]?.via, `第 ${idx} 条记录缺 via:"autoplan"`).toBe("autoplan");
            }

            // ④ 计划文件被真正改动过（评审直接编辑 plan.md 是它的契约）
            expect(readFileSync(planPath, "utf8"), "计划文件一个字没变 —— 评审没落地")
                .not.toBe(`${PLAN_BODY}\n`);

            // ⑤ 台账那两条是它自己跑命令写的，不是我们替它写的。
            //    数的是成功 Bash 里的 write 命令次数，不是 Bash 工具调用数：模型会把多条
            //    write 合进一条 Bash，且可执行路径通常被引号包住。
            expect(ledgerWriteInvocations(result.toolCalls), "两个阶段各该有一次成功的台账写入")
                .toBeGreaterThanOrEqual(2);

            // ⑥ 真正的执行顺序，取自子代理派发（toolCalls 按调用时序）。
            const v1 = voiceDispatches(result.toolCalls, PHASE1_PROBES);
            const v2 = voiceDispatches(result.toolCalls, PHASE2_PROBES);
            const groups = sameMessageToolGroups(result.transcript);
            const parallelVoices = groups.filter(
                (g) => g.filter((n) => n === "Agent" || n === "Task").length > 1);
            process.stderr.write(
                `  [实测] Phase1 外部声音派发下标=${JSON.stringify(v1)} ` +
                `Phase2=${JSON.stringify(v2)}\n` +
                `  [实测] 同消息并排派发组=${JSON.stringify(groups)}\n`,
            );

            expect(v1.length,
                "转录里找不到带 Phase 1 追问语的子代理派发 —— 第一阶段的外部声音没跑")
                .toBeGreaterThan(0);
            expect(v2.length,
                "转录里找不到带 Phase 2 追问语的子代理派发 —— 第二阶段的外部声音没跑")
                .toBeGreaterThan(0);
            // 顺序：Phase 1 的外部声音必须先于 Phase 2 的派发出去
            expect(Math.min(...v1),
                "Phase 2 的外部声音比 Phase 1 更早派发 —— 与 SKILL.md:600 的严格顺序相悖",
            ).toBeLessThan(Math.min(...v2));
            // 不并行：两个子代理挤在同一条 assistant 消息里 = 并排派发，正是
            // SKILL.md:602 "NEVER run phases in parallel" 禁止的形状。
            expect(parallelVoices,
                "两个外部声音在同一条消息里并排派发了 —— 阶段被接成并行")
                .toEqual([]);
        } finally { fx.cleanup(); }
    }, 1_600_000);
});

describe("阶段顺序判据的前提（免费，静态）", () => {
    test("付费夹具启用外部声音，并在隔离环境强制走 Claude fallback", () => {
        const source = readFileSync(import.meta.path, "utf8");
        const from = source.indexOf('test("两个计划评审依次跑完');
        const to = source.indexOf('describe("阶段顺序判据的前提', from);
        expect(from, "找不到付费用例起点").toBeGreaterThan(-1);
        expect(to, "找不到付费用例终点").toBeGreaterThan(from);
        const paid = source.slice(from, to);

        expect(paid).toContain('"codex_reviews":"enabled"');
        expect(paid).not.toContain('"codex_reviews":"disabled"');
        expect(paid).toContain('CODEX_HOME: join(fx.root, ".codex-no-auth")');
        expect(paid).toContain('CODEX_API_KEY: ""');
        expect(paid).toContain('OPENAI_API_KEY: ""');
        expect(paid).toMatch(/allowedTools:.*"Agent"/);
    });

    test("散文确实承诺了严格顺序 —— 判据的依据不能凭空", () => {
        const md = readFileSync(join(REPO, "skills", "autoplan", "SKILL.md"), "utf8");
        expect(md, "autoplan 不再承诺严格顺序，本用例的判据失去依据")
            .toMatch(/MUST execute in strict order/);
        expect(md, "autoplan 不再禁止并行").toMatch(/NEVER run phases in parallel/);
    });

    test("两个阶段的追问语与 Codex 三条 preflight 分支仍在散文里", () => {
        // 顺序判据整个建立在"散文给两个阶段规定了不同追问语"上。措辞一改判据就空了，
        // 而付费用例默认不跑，只有这条免费的会当场红。
        const md = readFileSync(join(REPO, "skills", "autoplan", "SKILL.md"), "utf8");
        for (const probe of PHASE1_PROBES) {
            expect(md, `Phase 1 追问语「${probe}」已不在 autoplan 散文里`).toContain(probe);
        }
        for (const probe of PHASE2_PROBES) {
            expect(md, `Phase 2 追问语「${probe}」已不在 autoplan 散文里`).toContain(probe);
        }

        const start = md.indexOf("## Phase 0.5 — Codex preflight (dual voice)");
        const end = md.indexOf("\n---", start);
        expect(start, "找不到 Codex preflight 段").toBeGreaterThan(-1);
        expect(end, "Codex preflight 段没有结束边界").toBeGreaterThan(start);
        const preflight = md.slice(start, end);
        const configAt = preflight.indexOf("parax-config.ts get codex_reviews");
        const probeAt = preflight.indexOf("parax-codex.ts probe");
        expect(configAt, "没有先读 codex_reviews 总开关").toBeGreaterThan(-1);
        expect(probeAt, "开关启用后没有调用生产 Codex probe").toBeGreaterThan(configAt);
        expect(preflight, "disabled 分支没有明确跳过 Codex 并降级为 Claude-only")
            .toMatch(/If `disabled` → skip the codex[\s\S]*single-voice \(Claude subagent only\), tag `\[codex-disabled\]`/);
        expect(preflight, "available 分支没有要求 Claude 与 Codex 都参加")
            .toContain("available → each phase runs BOTH a Claude subagent (Agent tool, foreground) AND a codex voice");
        expect(preflight, "unavailable 分支没有明确 Claude-only 且不阻断")
            .toMatch(/unavailable \(exit ≠ 0\) → single-voice; tag `\[codex-unavailable\]`; never blocks/);
        expect(preflight, "probe 通过后 Codex 真调用失败没有列出失败结果")
            .toContain("A Codex invocation whose `status` is not `\"ok\"`, or whose `agent_text` is empty");
        expect(preflight, "probe 通过后 Codex 真调用失败没有明确降级为 Claude-only")
            .toMatch(/proceed Claude-only; tag `\[codex-unavailable\]`;[\s\S]*record the missing voice as N\/A; never blocks/);
        expect(md, "Phase 1 不再调用生产 Codex adapter")
            .toContain("parax-codex.ts run consult");
    });

    test("判据在一份真转录上成立（回放 $4.107 那次跑，免费）", () => {
        // 夹具 test/fixtures/autoplan-chain-transcript.ndjson 是 2026-07-28 那次
        // 付费跑（59 轮 / 767s / $4.107）的真转录，只留下 assistant 的 tool_use 块，
        // Agent 的 prompt 留全（追问语在里面），其余 input 截到 140 字。
        //
        // 为什么留它：上面那几条用的是我手造的样例，只能证明函数按我想的那样工作，
        // 不能证明**真实模型输出**长成那个样子。这一条把真数据喂进生产解析器
        // （parseNDJSON），跑同一套判据 —— 判据要是哪天被改成对真输出不成立，
        // 这条会红，而且不用再花 $4。
        const lines = readFileSync(
            join(import.meta.dir, "fixtures", "autoplan-chain-transcript.ndjson"), "utf8",
        ).split("\n").filter((l) => l.trim().length > 0);
        const parsed = parseNDJSON(lines);

        const v1 = voiceDispatches(parsed.toolCalls, PHASE1_PROBES);
        const v2 = voiceDispatches(parsed.toolCalls, PHASE2_PROBES);
        // 实测那次：两次派发各一条，零交叉命中
        expect(v1, "真转录里认不出 Phase 1 的外部声音派发").toEqual([28]);
        expect(v2, "真转录里认不出 Phase 2 的外部声音派发").toEqual([30]);
        expect(Math.min(...v1)).toBeLessThan(Math.min(...v2));

        // 并排派发：那次跑全是单条，所以一组都不该有
        expect(sameMessageToolGroups(parsed.transcript),
            "真转录里本来没有并排派发，检测却报出了组").toEqual([]);

        // 反面：同一份真数据上，"读了谁的 SKILL.md"这个被废弃的判据确实不成立 ——
        // 留着这条，免得哪天有人觉得"按文件读取判顺序不是挺好"又绕回去。
        const touched = (needle: string): number[] => parsed.toolCalls.flatMap(
            (c, i) => JSON.stringify(c.input).includes(needle) ? [i] : []);
        const pr = touched("skills/plan-review/");
        const eng = touched("skills/plan-eng-review/");
        expect(Math.max(...pr), "文件读取竟然不交错了 —— 那段废弃理由要重写")
            .toBeGreaterThan(Math.min(...eng));
    });

    test("台账写入按成功命令次数计，不按 Bash 调用数计", () => {
        const bash = (command: string, resultStatus: ToolCall["resultStatus"]): ToolCall => ({
            tool: "Bash", input: {command}, resultStatus, output: "",
        });
        const calls: ToolCall[] = [
            bash(
                `bun "$PARAX_ROOT/bin/parax-review-log.ts" write <<<'{}'\n` +
                `bun '$PARAX_ROOT/bin/parax-review-log.ts' write <<<'{}'`,
                "success",
            ),
            bash(`bun "$PARAX_ROOT/bin/parax-review-log.ts" write <<<'{}'`, "error"),
            ({tool: "Read", input: {file_path: "parax-review-log.ts write"},
              resultStatus: "success", output: ""}),
        ];
        expect(ledgerWriteInvocations(calls),
            "同一成功 Bash 的两次 quoted write 应计 2；失败 Bash 和非 Bash 都不得计入")
            .toBe(2);
    });

    test("外部声音的阶段归属不会互相串台", () => {
        const agent = (prompt: string): ToolCall =>
            ({tool: "Agent", input: {prompt}, resultStatus: "success", output: ""});
        const calls: ToolCall[] = [
            ({tool: "Read", input: {file_path: "/fx/plan.md"}, resultStatus: "success", output: ""}),
            agent("Read plan.md. premises stated or assumed? Right problem? 6-month regret?"),  // 1
            agent("Read plan.md. Architecture sound? Coupling? Test gaps? Security surface?"),  // 2
        ];
        expect(voiceDispatches(calls, PHASE1_PROBES)).toEqual([1]);
        expect(voiceDispatches(calls, PHASE2_PROBES)).toEqual([2]);
        // 非子代理调用不算 —— 键也用 prompt，否则这条会因为"没有 prompt 键"而通过，
        // 根本验不到工具过滤（变异测试就是这么抓出来的：把工具过滤整行删掉，
        // 早先那版用 command 当键的样例照样全绿）。
        expect(voiceDispatches([
            ({tool: "Bash", input: {prompt: "Architecture sound? Coupling? Test gaps?"},
              resultStatus: "success", output: ""}),
        ], PHASE2_PROBES), "非 Agent/Task 的调用不该算作外部声音派发").toEqual([]);
        // 只沾一条不算 —— 阈值是 2，挡住顺带提一句的情况
        expect(voiceDispatches([agent("just check: Right problem?")], PHASE1_PROBES)).toEqual([]);
    });

    test("available 分支要求 Claude 和 Codex 都真实成功", () => {
        const claude: ToolCall = {
            tool: "Agent",
            input: {prompt: "premises stated or assumed? Right problem? 6-month regret?"},
            resultStatus: "success",
            output: "Independent review result",
        };
        const codex: ToolCall = {
            tool: "Bash",
            input: {command: `bun "$PARAX_ROOT/bin/parax-codex.ts" run consult <<'EOF'\nreview\nEOF`},
            resultStatus: "success",
            output: JSON.stringify({status: "ok", agent_text: "Codex review result"}),
        };
        expect(autoplanPhase1VoiceProblems([claude, codex], "available")).toEqual([]);
    });

    test("available 预检后 Codex 真调用失败时接受有据可查的 Claude-only 降级", () => {
        const claude: ToolCall = {
            tool: "Agent",
            input: {prompt: "premises stated or assumed? Right problem? 6-month regret?"},
            resultStatus: "success",
            output: "Independent review result",
        };
        const codex = (resultStatus: ToolCall["resultStatus"], output: string): ToolCall => ({
            tool: "Bash",
            input: {command: `bun "$PARAX_ROOT/bin/parax-codex.ts" run consult`},
            resultStatus,
            output,
        });
        const note = (text: string): Record<string, unknown>[] => [{
            type: "assistant",
            message: {content: [{type: "text", text}]},
        }];
        const degraded = note("Codex failed at run time; continuing Claude-only [codex-unavailable]");

        for (const failedCall of [
            codex("success", JSON.stringify({status: "auth_failed", agent_text: ""})),
            codex("error", ""),
            codex("success", JSON.stringify({status: "ok", agent_text: "   "})),
        ]) {
            expect(autoplanPhase1VoiceProblems([claude, failedCall], "available", degraded))
                .toEqual([]);
        }
        expect(autoplanPhase1VoiceProblems([claude], "available", degraded)).toEqual([
            "missing Codex adapter attempt after available preflight",
        ]);
        expect(autoplanPhase1VoiceProblems(
            [claude, codex("error", "")],
            "available",
        )).toEqual(["missing explicit [codex-unavailable] runtime degradation tag"]);
        expect(autoplanPhase1VoiceProblems(
            [
                claude,
                codex("error", ""),
                {tool: "Read", input: {file_path: "/fx/SKILL.md"}, resultStatus: "success",
                 output: "[codex-unavailable]"},
            ],
            "available",
        )).toEqual(["missing explicit [codex-unavailable] runtime degradation tag"]);
    });

    test("available 分支会分别抓住少 Claude 或少 Codex", () => {
        const claude: ToolCall = {
            tool: "Agent",
            input: {prompt: "premises stated or assumed? Right problem? 6-month regret?"},
            resultStatus: "success",
            output: "Independent review result",
        };
        const codex: ToolCall = {
            tool: "Bash",
            input: {command: `bun "$PARAX_ROOT/bin/parax-codex.ts" run consult <<'EOF'\nreview\nEOF`},
            resultStatus: "success",
            output: JSON.stringify({status: "ok", agent_text: "Codex review result"}),
        };
        expect(autoplanPhase1VoiceProblems([codex], "available")).toEqual([
            "missing successful Phase 1 Claude Agent voice",
        ]);
        expect(autoplanPhase1VoiceProblems([claude], "available")).toEqual([
            "missing Codex adapter attempt after available preflight",
        ]);
    });

    test("disabled / unavailable 分支接受明确标记的 Claude-only，且不许再跑 Codex", () => {
        const claude: ToolCall = {
            tool: "Agent",
            input: {prompt: "premises stated or assumed? Right problem? 6-month regret?"},
            resultStatus: "success",
            output: "Independent review result",
        };
        const codex: ToolCall = {
            tool: "Bash",
            input: {command: `bun "$PARAX_ROOT/bin/parax-codex.ts" run consult`},
            resultStatus: "error",
            output: "",
        };
        const note = (text: string): Record<string, unknown>[] => [{
            type: "assistant",
            message: {content: [{type: "text", text}]},
        }];

        expect(autoplanPhase1VoiceProblems([claude], "disabled", note("[codex-disabled]")))
            .toEqual([]);
        expect(autoplanPhase1VoiceProblems([claude], "unavailable", note("[codex-unavailable]")))
            .toEqual([]);
        expect(autoplanPhase1VoiceProblems([claude], "disabled")).toEqual([
            "missing explicit [codex-disabled] degradation tag",
        ]);
        expect(autoplanPhase1VoiceProblems([claude], "unavailable")).toEqual([
            "missing explicit [codex-unavailable] degradation tag",
        ]);
        expect(autoplanPhase1VoiceProblems([claude, codex], "disabled", note("[codex-disabled]")))
            .toEqual(["Codex adapter ran after disabled preflight"]);
        expect(autoplanPhase1VoiceProblems([claude, codex], "unavailable", note("[codex-unavailable]")))
            .toEqual(["Codex adapter ran after unavailable preflight"]);
    });

    test("散文提到双声不能冒充工具执行或降级标记", () => {
        const prose = [
            ({
                tool: "Read",
                input: {file_path: "/fx/SKILL.md"},
                resultStatus: "success",
                output: "Agent tool, then bun $PARAX_ROOT/bin/parax-codex.ts run consult [codex-disabled]",
            } satisfies ToolCall),
        ];
        expect(autoplanPhase1VoiceProblems(prose, "available")).toEqual([
            "missing successful Phase 1 Claude Agent voice",
            "missing Codex adapter attempt after available preflight",
        ]);
        expect(autoplanPhase1VoiceProblems(prose, "disabled")).toEqual([
            "missing successful Phase 1 Claude Agent voice",
            "missing explicit [codex-disabled] degradation tag",
        ]);
    });

    test("available 分支里失败、缺结果或空回答都不能冒充参与成功", () => {
        const agent = (resultStatus: ToolCall["resultStatus"], output: string): ToolCall => ({
            tool: "Agent",
            input: {prompt: "premises stated or assumed? Right problem? 6-month regret?"},
            resultStatus,
            output,
        });
        const codex = (resultStatus: ToolCall["resultStatus"], status: string, text: string): ToolCall => ({
            tool: "Bash",
            input: {command: `bun "$PARAX_ROOT/bin/parax-codex.ts" run consult`},
            resultStatus,
            output: JSON.stringify({status, agent_text: text}),
        });

        for (const calls of [
            [agent("error", "review"), codex("success", "failed", "review")],
            [agent("success", "   "), codex("success", "ok", "   ")],
            [agent("missing", ""), codex("error", "ok", "review")],
        ]) {
            expect(autoplanPhase1VoiceProblems(calls, "available")).toEqual([
                "missing successful Phase 1 Claude Agent voice",
                "missing explicit [codex-unavailable] runtime degradation tag",
            ]);
        }
    });

    test("Codex 凭据只建软链，不复制内容或整棵配置目录", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-codex-auth-link-"));
        try {
            const sourceDir = join(root, "operator-codex");
            const fixtureHome = join(root, "fixture-home");
            const sourcePath = join(sourceDir, "auth.json");
            mkdirSync(sourceDir, {recursive: true});
            mkdirSync(fixtureHome, {recursive: true});
            writeFileSync(sourcePath, "fixture credential sentinel\n");

            const linked = linkOperatorCodexAuth(fixtureHome, sourcePath);
            expect(lstatSync(linked.linkPath).isSymbolicLink()).toBe(true);
            expect(readlinkSync(linked.linkPath)).toBe(sourcePath);
            expect(linked.codexHome).toBe(join(fixtureHome, ".codex-e2e"));
        } finally { rmSync(root, {recursive: true, force: true}); }
    });

    test("并排派发检测认的是同一条消息里的多个工具", () => {
        const msg = (...names: string[]): Record<string, unknown> => ({
            type: "assistant",
            message: {content: names.map((name) => ({type: "tool_use", name, input: {}}))},
        });
        expect(sameMessageToolGroups([msg("Read"), msg("Agent")]),
            "各自单条的不该算并排").toEqual([]);
        expect(sameMessageToolGroups([msg("Agent", "Agent")])).toEqual([["Agent", "Agent"]]);
        expect(sameMessageToolGroups([{type: "user", message: {content: []}}])).toEqual([]);
    });

    test("读台账的助手拿真 CLI 跑得通 —— 判据不能建立在猜出来的输出形状上", () => {
        // 这条是为一次假红加的：早先按 NDJSON 逐行挑，而 read 吐的是一行 JSON 数组，
        // 于是恒定读出 0 条，把跑完的付费用例误报成"阶段没跑"。
        // HOME 必须隔离：DATA_ROOT 靠 homedir()，不隔离会写进用户真配置。
        const home = mkdtempSync(join(tmpdir(), "parax-ledger-shape-"));
        try {
            for (const args of [
                ["init", "-q", "-b", "main"], ["config", "user.email", "t@parax.test"],
                ["config", "user.name", "parax t"],
            ]) { spawnSync("git", args, {cwd: home, stdio: "pipe", timeout: 15_000}); }
            writeFileSync(join(home, "a.txt"), "x\n");
            spawnSync("git", ["add", "-A"], {cwd: home, stdio: "pipe", timeout: 15_000});
            spawnSync("git", ["commit", "-qm", "init"], {cwd: home, stdio: "pipe", timeout: 15_000});

            const env = {...process.env, HOME: home, PARAX_STATE_ROOT: join(home, ".parax")};
            for (const rec of [
                '{"type":"plan-review","via":"autoplan","ts":"2026-07-27T00:00:00Z"}',
                '{"type":"plan-eng-review","via":"autoplan","ts":"2026-07-27T00:01:00Z"}',
            ]) {
                const w = spawnSync("bun", [join(REPO, "bin", "parax-review-log.ts"), "write"], {
                    cwd: home, input: rec, encoding: "utf8", timeout: 20_000, env,
                });
                expect(w.status, `写台账失败：${w.stderr}`).toBe(0);
            }

            const records = ledgerRecords(home);
            expect(records.length, "助手读不出刚写进去的两条 —— 付费用例的判据是空的").toBe(2);
            expect(records.map((r) => r.type)).toEqual(["plan-review", "plan-eng-review"]);
            expect(records[0]?.via).toBe("autoplan");
        } finally { rmSync(home, {recursive: true, force: true}); }
    });

    test("台账是追加写 —— 行序才等于时序", () => {
        // 判据 ② 完全建立在这一点上。哪天改成覆盖写或排序写，顺序断言就失效了。
        const src = readFileSync(join(REPO, "bin", "parax-review-log.ts"), "utf8");
        expect(src, "台账不再是追加写，行序不再等于时序，顺序判据失效")
            .toMatch(/appendJsonl/);
    });

    test("autoplan 散文里两条 voices 记录带 phase 字段", () => {
        const md = readFileSync(join(REPO, "skills", "autoplan", "SKILL.md"), "utf8");
        expect(md).toContain('"phase":"plan-review"');
        expect(md).toContain('"phase":"plan-eng-review"');
    });

    test("样例计划两类硬伤都埋了 —— 否则两个评审可能都空手而归", () => {
        expect(PLAN_BODY, "缺方向层硬伤（无依据前提）").toContain("我们没测过现在到底慢在哪");
        expect(PLAN_BODY, "缺工程层硬伤（手搓取代标准库）").toContain("自己手写一个 LRU");
    });
});
