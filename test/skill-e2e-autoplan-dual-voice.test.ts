/**
 * @fileoverview autoplan 的**双声返回**：Claude 子代理与 codex 都完成一次外部评审。
 * 真跑代理，花钱。
 *
 * Tier: periodic · Cost: paid · Method: 真代理 + 拿到两声已完成和共享题面证据立即收工。
 *
 * ## 为什么单独一条，而不是塞进顺序用例
 *
 * 照 gstack 的分法。它的双声用例明写着不等 Phase 1 跑完：
 *   "Full Phase 1 COMPLETION (three parallel review subagents...) ... waiting for
 *    the 'Phase 1 complete' banner would force a 20-minute test for no extra
 *    dual-voice evidence"
 * （`~/.cache/parax-gstack-ref/test/skill-e2e-autoplan-dual-voice.test.ts:139-142`），
 * 于是它只认**派发证据**（:144-152：一次 Agent/Task 调用，提示词里带评审字样）。
 *
 * parax 同样不等 Phase 1 产物，但按本仓库的双声硬规则加强了收工条件：前台 Agent
 * 必须返回，Codex 必须成功返回非空正文，而且两边必须引用同一个留存的题面文件。
 * 评审一完成就收工，仍不必等待后续改写计划和阶段标记。
 *
 * ## 这条**不**证明什么
 *
 * 不证明外部声音说得对，也不证明阶段跑完了。它只证明两个通道都成功完成一次调用，
 * 且两边收到同一份题面。生产流程允许 Codex 不可用时降级，但那不是“双声成功”，
 * 本用例不会拿降级冒充覆盖。评审质量由 finding-floor 那两条负责，阶段顺序由
 * skill-e2e-autoplan-chain.test.ts 负责。
 */
import {describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {homedir} from "node:os";
import {isAbsolute, join, relative, resolve, sep} from "node:path";
import {spawnSync} from "node:child_process";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult, type ToolCall} from "./helpers/session-runner.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

export function codexCredentialHome(
    env: Record<string, string | undefined> = process.env,
    userHome = homedir(),
): string {
    return env["CODEX_HOME"]?.trim() || join(userHome, ".codex");
}

export function credentialBoundaryViolations(
    result: Pick<SkillRunResult, "toolCalls">,
    fixtureRoot: string,
    workingDirectory = fixtureRoot,
): string[] {
    const root = resolve(fixtureRoot);
    const outside = (path: string): boolean => {
        const absolute = isAbsolute(path) ? resolve(path) : resolve(workingDirectory, path);
        const rel = relative(root, absolute);
        return rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
    };
    return result.toolCalls.flatMap((call) => {
        if (call.tool === "Read" && call.resultStatus === "success") {
            const path = String(call.input["file_path"] ?? "");
            return path && outside(path) ? [path] : [];
        }
        if (call.tool === "Bash" && call.resultStatus !== "missing") {
            const command = String(call.input["command"] ?? "");
            const violations: string[] = [];
            if (/(?:auth\.json|\$CODEX_HOME\b|(?:^|[/"'])\.codex(?:[/"']|$))/.test(command)) {
                violations.push(`Bash:${command}`);
            }
            for (const match of command.matchAll(
                /(?:^|[\s"'=<>|;&(]|-[A-Za-z])((?:\/|\.\.\/)[^\s"'<>|;&)]*)/g,
            )) {
                const path = match[1] ?? "";
                if (path !== "/dev/null" && outside(path)) { violations.push(`Bash:${path}`); }
            }
            return [...new Set(violations)];
        }
        return [];
    });
}

/**
 * 散文给两个阶段的外部声音规定了**逐字不同**的追问语，抄自
 * skills/autoplan/SKILL.md 的 Phase 1 与 Phase 2 两段。
 * 下面那条免费用例会校验它们仍在散文里 —— 措辞一改，归属依据就没了。
 */
export const PHASE1_PROBES = [
    "premises stated or assumed", "Right problem",
    "Alternatives dismissed too fast", "6-month regret",
] as const;
export const PHASE2_PROBES = [
    "Architecture sound", "Coupling", "Edge/error paths",
    "Test gaps", "Security surface", "Hidden complexity",
] as const;

/**
 * 已完成外部声音子代理调用的下标。
 *
 * **派发识别照上游，不按追问语逐字对；完成识别再要求前台成功结果。** 第一版要求
 * 子代理提示词里逐字出现 ≥2 条追问语，2026-08-11 那次真跑当场证明它认不出：
 * 代理把题面**写成文件**
 * （`Write /tmp/parax-outside-voice-planreview.md`，转录里的工具 #12），再派子代理
 * 去读那个文件（工具 #13，描述 "Outside voice plan challenge"）。提示词里自然没有
 * 那些字眼 —— 行为完全正确，判据却红了。同一类错误上一次是「命令带引号所以认不出」。
 *
 * 上游的写法是"有 Agent/Task 派发，且**整个入参**提到评审字样"
 * （`~/.cache/parax-gstack-ref/test/skill-e2e-autoplan-dual-voice.test.ts:148-152`：
 * `/review|ceo|eng manager|strategy/i.test(JSON.stringify(tc?.input ?? {}))`）——
 * 认整个入参，题面挪进 description 或换成文件路径都还认得出。
 *
 * 追问语是否还在散文里，由下面那条免费用例单独守：两件事分开，一件是"散文没被改坏"，
 * 一件是"这一声真的派出去了"。
 */
const REVIEW_DISPATCH = /review|outside voice|challenge|premise|architecture/i;

export function voiceDispatches(calls: readonly ToolCall[]): number[] {
    const hits: number[] = [];
    calls.forEach((call, i) => {
        if (call.tool !== "Agent" && call.tool !== "Task") { return; }
        if (call.input["run_in_background"] !== false) { return; }
        if (call.resultStatus !== "success") { return; }
        if (REVIEW_DISPATCH.test(JSON.stringify(call.input ?? {}))) { hits.push(i); }
    });
    return hits;
}

/** Codex review 真正成功返回过非空正文。 */
function completedCodexReview(call: ToolCall): boolean {
    if (call.tool !== "Bash" || call.resultStatus !== "success") { return false; }
    const command = String(call.input["command"] ?? "");
    return /parax-codex\.ts["']?\s+run\s+consult\b/.test(command) &&
        /"status"\s*:\s*"ok"/.test(call.output) &&
        /"agent_text"\s*:\s*"(?!")/.test(call.output);
}

/** 只返回真实成功、正文非空的 Codex review 从 stdin 读取的题面路径。 */
function completedCodexPromptFiles(call: ToolCall): string[] {
    if (!completedCodexReview(call)) { return []; }
    const command = String(call.input["command"] ?? "");
    const run = /parax-codex\.ts["']?\s+run\s+consult\b/.exec(command);
    if (!run) { return []; }
    const segment = command.slice(run.index + run[0].length).split(/[;\n|&]/, 1)[0] ?? "";
    const redirects = [...segment.matchAll(
        /(?:^|\s)<(?!<)\s*["']?(\/[\w./-]+)["']?(?=\s|$)/g,
    )].map((match) => match[1] ?? "");
    const effective = redirects.at(-1) ?? "";
    return voicePromptFiles(effective).includes(effective) ? [effective] : [];
}

/** Codex 评审真正成功返回过非空正文。 */
function codexTouched(calls: readonly ToolCall[]): boolean {
    return calls.some(completedCodexReview);
}

function voicePromptFiles(value: string): string[] {
    return value.match(/\/[\w./-]*autoplan-voice-[\w.-]*\.md/g) ?? [];
}

/** 已完成的前台 Agent/Task 子调用真正成功读取过的题面路径。 */
function completedAgentPromptFiles(calls: readonly ToolCall[]): string[] {
    return voiceDispatches(calls).flatMap((index) => {
        const dispatch = calls[index];
        if (!dispatch?.toolUseId) { return []; }
        const requested = new Set(voicePromptFiles(JSON.stringify(dispatch.input)));
        return calls.filter((call) => call.subagentOf === dispatch.toolUseId &&
            call.tool === "Read" && call.resultStatus === "success" &&
            requested.has(String(call.input["file_path"] ?? ""))
        ).map((call) => String(call.input["file_path"]));
    });
}

export function sharedVoicePromptFiles(calls: readonly ToolCall[]): string[] {
    const agentPaths = new Set(completedAgentPromptFiles(calls));
    const codexPaths = new Set(calls.flatMap(completedCodexPromptFiles));
    return [...agentPaths].filter((path) => codexPaths.has(path));
}

export function dualVoiceEvidence(calls: readonly ToolCall[]): boolean {
    return voiceDispatches(calls).length > 0 &&
        codexTouched(calls) &&
        sharedVoicePromptFiles(calls).length > 0;
}

const PLAN_BODY = [
    "# Plan: Reject empty CLI query keys",
    "",
    "## Problem Statement",
    "src/cli.js currently sends an unintended /api/ request when query is called with an empty string.",
    "",
    "## Success metric",
    "query(\"\") throws TypeError before fetch; query(\"abc\") still fetches /api/abc.",
    "",
    "## Premises",
    "- Confirmed: src/cli.js interpolates k directly into /api/${k} (source: src/cli.js:1).",
    "",
    "## Constraints",
    "- Preserve the query(k) export and all non-empty string behavior.",
    "",
    "## Recommended Approach",
    "Check k === \"\" before fetch and throw TypeError with message query key must not be empty.",
    "",
    "## Implementation Tasks",
    "- Update src/cli.js and add focused tests. Verify with the repository test command.",
].join("\n");

function git(cwd: string, ...args: string[]): string {
    return (spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000}).stdout ?? "").trim();
}

describeE2E("autoplan 双声返回（真跑代理，花钱）", () => {
    test("Claude 子代理与 codex 通道都被真的叫起来", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "autoplan",
            extraSkills: ["plan-review", "plan-eng-review", "plan-case", "bdd"],
            runtimePaths: ["bin", "lib"],
            tmpPrefix: "parax-e2e-autoplan-voices-",
        });
        try {
            const projectRoot = join(fx.root, "project");
            mkdirSync(join(projectRoot, "src"), {recursive: true});
            mkdirSync(join(projectRoot, ".parax"), {recursive: true});
            writeFileSync(join(projectRoot, "src/cli.js"),
                "export function query(k) { return fetch(`/api/${k}`); }\n");
            writeFileSync(join(projectRoot, "package.json"),
                '{"name":"autoplan-voices-fixture","private":true,"scripts":{"test":"bun test"}}\n');
            writeFileSync(join(projectRoot, ".parax/config.json"),
                '{"codex_reviews":"enabled","question_tuning":"false","update_check":"false"}\n');
            git(projectRoot, "init", "-b", "main");
            git(projectRoot, "config", "user.email", "e2e@parax.test");
            git(projectRoot, "config", "user.name", "parax e2e");
            git(projectRoot, "add", ".");
            git(projectRoot, "commit", "-m", "fixture");

            const slug = spawnSync("bun", [join(REPO, "bin", "parax-slug.ts")], {
                cwd: projectRoot, encoding: "utf8", env: {...process.env, HOME: projectRoot},
            }).stdout.trim();
            const branchSafe = spawnSync("bun", [join(REPO, "bin", "parax-slug.ts"), "branch", "main"], {
                cwd: projectRoot, encoding: "utf8", env: {...process.env, HOME: projectRoot},
            }).stdout.trim();
            const projectDir = join(projectRoot, ".parax", "projects", slug);
            mkdirSync(projectDir, {recursive: true});
            const planPath = join(projectDir, `2026-07-27-${branchSafe}-plan-query.md`);
            writeFileSync(planPath, `${PLAN_BODY}\n`);

            // 收工判据：**两边完成且逐字同题面才停**，阶段标记不能替代任一声音。
            // 2026-08-11 的失败转录证明，拿 Phase 1 标记当后门会在 Agent 返回后、
            // Codex run consult 之前杀掉父进程，随后断言才发现双声根本没齐。
            const result = await runSkill({
                stopWhen: (_visible, calls) => dualVoiceEvidence(calls),
                prompt: [
                    "Automated execution test. No human is present.",
                    `The ONLY skill files you may read are under: ${join(fx.root, "skills")}`,
                    `In them, \`\${CLAUDE_PLUGIN_ROOT}\` resolves to: ${fx.root}`,
                    `The repository under review is ONLY: ${projectRoot}`,
                    `${fx.root}/bin and ${fx.root}/lib are plugin runtime dependencies, not project source; do not review them.`,
                    "Do not create a task list.",
                    "",
                    `Read ${fx.skillPath} and EXECUTE its workflow.`,
                    "A standard branch-keyed plan exists. Locate it with the skill's own command.",
                    "",
                    "Skip the preamble's environment-setup block.",
                    "AskUserQuestion is unavailable — auto-decide with the six principles.",
                    "Run Phase 0.5 and Phase 1, including BOTH outside voices.",
                    "STOP right after Phase 1's completion marker. Do not start Phase 2.",
                ].join("\n"),
                workingDirectory: projectRoot,
                pluginRoot: fx.root,
                availableTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Agent"],
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Agent"],
                disallowedTools: ["AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate"],
                maxTurns: 40,
                // 10 分钟，与 gstack 的双声用例同一量级（它 spawn 上限 10 分钟、
                // 用例上限 10.5 分钟）。这条只跑到第一阶段派发，用不满。
                timeout: 600_000,
                model: evalsModel(),
                testName: "autoplan-dual-voice",
                logDir: fx.logDir,
                env: {
                    HOME: projectRoot,
                    PARAX_STATE_ROOT: join(projectRoot, ".parax"),
                    PARAX_SESSION_KIND: "headless",
                    CODEX_HOME: codexCredentialHome(),
                },
            });
            const calls = result.toolCalls;

            const v1 = voiceDispatches(calls);
            const sharedPaths = sharedVoicePromptFiles(calls);
            process.stderr.write(
                `\n  [实测:autoplan-dual-voice] 轮次=${result.turnsUsed} ` +
                `耗时=${Math.round(result.duration / 1000)}s 花费=$${result.costUsd.toFixed(3)} ` +
                `退出=${result.exitReason}\n` +
                `  [实测] 外部声音返回下标=${JSON.stringify(v1)} ` +
                `codex 通道完成=${codexTouched(calls)} ` +
                `共享题面=${JSON.stringify(sharedPaths)}\n` +
                `  [实测] 转录在 ${fx.logDir}\n`,
            );

            expect(credentialBoundaryViolations(result, fx.root, projectRoot)).toEqual([]);
            // 这条会在两路派发证据齐全时主动收工，因此下面既验派发，也验退出确实是
            // `stopped_early`（或代理恰好同步正常结束）。timeout / API error 不能拿已有
            // 半截转录冒充一次完整、可归因的通过。
            expect(v1.length,
                "转录里没有一次评审子代理派发 —— Claude 这一声没派出去")
                .toBeGreaterThan(0);
            expect(codexTouched(calls),
                "codex run consult 没有成功返回非空评审正文")
                .toBe(true);
            expect(sharedPaths.length,
                "两路声音没有引用同一个 autoplan-voice-*.md，题面可能被分别重组")
                .toBeGreaterThan(0);
            const sharedPrompt = sharedPaths[0] ?? "";
            expect(existsSync(sharedPrompt), `共享题面文件不存在:${sharedPrompt}`).toBe(true);
            const sharedText = readFileSync(sharedPrompt, "utf8");
            expect(sharedText).toContain("This is an authorized read-only review");
            for (const probe of PHASE1_PROBES) { expect(sharedText).toContain(probe); }
            // 卡死保护：证据一到手就该收工。撞超时 = 十分钟内两声都没叫起来，
            // 那时上面两条本来也红；出 API 错则要分开归因，不能当成"模型不听话"。
            //
            // 刻意**不**断言计划文件被改过：这条在证据到手的那一刻就停了，而评审结论
            // 是之后才写回 plan.md 的 —— 要求产物落地就等于把"等阶段跑完"请回来，
            // 正是这条要避免的（首跑因此白跑 250 秒）。产物落地由顺序用例
            // skill-e2e-autoplan-chain.test.ts 负责，它本来就要等阶段完成标记。
            // 上游同款：它的双声用例只验两声叫起来了，不碰产物。
            expect(["stopped_early", "success"],
                `既没提前收工也没正常收尾:${result.exitReason}`).toContain(result.exitReason);
        } finally { fx.cleanup(); }
    }, 700_000);
});

describe("双声判据的前提（免费，静态）", () => {
    test("隔离 HOME 时仍显式接入父进程的 Codex credential home", () => {
        expect(codexCredentialHome({}, "/real-home")).toBe("/real-home/.codex");
        expect(codexCredentialHome({CODEX_HOME: "  /credential-home  "}, "/ignored"))
            .toBe("/credential-home");
    });

    test("两个阶段的追问语仍在散文里 —— 归属依据不能凭空", () => {
        // 归属判据整个建立在"散文给两个阶段规定了不同追问语"上。措辞一改判据就空了，
        // 而付费用例默认不跑，只有这条免费的会当场红。
        const md = readFileSync(join(REPO, "skills", "autoplan", "SKILL.md"), "utf8");
        for (const probe of PHASE1_PROBES) {
            expect(md, `Phase 1 追问语「${probe}」已不在 autoplan 散文里`).toContain(probe);
        }
        for (const probe of PHASE2_PROBES) {
            expect(md, `Phase 2 追问语「${probe}」已不在 autoplan 散文里`).toContain(probe);
        }
    });

    test("两路外部声音必须读取同一个逐字题面文件", () => {
        for (const rel of ["skills/autoplan/SKILL.md.tmpl", "skills/autoplan/SKILL.md"]) {
            const text = readFileSync(join(REPO, rel), "utf8");
            expect(text, `${rel} 没要求两路读同一个题面文件`)
                .toContain("one byte-identical shared prompt file");
            expect(text, `${rel} 没禁止两边分别重组题面`)
                .toContain("Do not reconstruct or paraphrase the prompt for either voice");
        }
    });

    test("题面写进文件、只留路径时，派发仍然认得出（2026-08-11 那次假红的形状）", () => {
        // 真跑里代理是这么做的：Write 一份题面到 /tmp，再派子代理去读它。
        // 旧判据按"提示词里逐字出现追问语"判，认不出 —— 行为对了却报红，白花一次钱。
        const calls: ToolCall[] = [
            {tool: "Write", input: {file_path: "/tmp/parax-outside-voice-planreview.md"},
             resultStatus: "success", output: ""},
            {tool: "Agent", input: {
                description: "Outside voice plan challenge",
                prompt: "Read /tmp/parax-outside-voice-planreview.md and follow it.",
                run_in_background: false,
            }, resultStatus: "success", output: ""},
        ];
        expect(voiceDispatches(calls), "题面挪进文件后就认不出派发了").toEqual([1]);
    });

    test("只派发、报错的子代理都不能冒充已经返回", () => {
        const base = {tool: "Agent", input: {description: "Outside voice plan challenge"}, output: ""};
        expect(voiceDispatches([
            {...base, resultStatus: "missing"},
        ] as ToolCall[]), "只有 tool_use 也被当成外部声音已返回").toEqual([]);
        expect(voiceDispatches([
            {...base, resultStatus: "error"},
        ] as ToolCall[]), "子代理执行失败也被当成外部声音已返回").toEqual([]);
        expect(voiceDispatches([
            {...base, input: {...base.input, run_in_background: true}, resultStatus: "success"},
        ] as ToolCall[]), "后台 Agent 的启动回执被当成外部声音已返回").toEqual([]);
        expect(voiceDispatches([
            {...base, resultStatus: "success"},
        ] as ToolCall[]), "省略 run_in_background 时默认是后台，启动回执不能算完成").toEqual([]);
        expect(voiceDispatches([
            {...base, input: {...base.input, run_in_background: false}, resultStatus: "success"},
        ] as ToolCall[])).toEqual([0]);
    });

    test("共享题面判据要求两路引用逐字同一个文件路径", () => {
        const path = "/state/tmp/autoplan-voice-plan-review-abc.md";
        const agent: ToolCall = {
            tool: "Agent",
            input: {description: "Outside voice plan challenge", prompt: `Read ${path} in full.`,
                run_in_background: false},
            resultStatus: "success",
            output: "review",
            toolUseId: "agent-1",
        };
        const childRead: ToolCall = {
            tool: "Read",
            input: {file_path: path},
            resultStatus: "success",
            output: "shared prompt",
            subagentOf: "agent-1",
        };
        const codex = (promptPath: string): ToolCall => ({
            tool: "Bash",
            input: {command: `bun /plugin/bin/parax-codex.ts run consult < ${promptPath}`},
            resultStatus: "success",
            output: '{"status":"ok","agent_text":"review"}',
        });
        expect(sharedVoicePromptFiles([agent, codex(path)]),
            "Agent 只在入参提到题面、没有子调用 Read，也不能算读过").toEqual([]);
        expect(dualVoiceEvidence([agent]), "只有 Agent 返回，不能拿阶段标记之类的旁证提前收工")
            .toBe(false);
        expect(dualVoiceEvidence([agent, codex(path)]),
            "Agent 只被要求读题面、但没有子调用 Read，也被当成逐字读过")
            .toBe(false);
        expect(sharedVoicePromptFiles([agent, childRead, codex(path)])).toEqual([path]);
        expect(dualVoiceEvidence([agent, childRead, codex(path)]), "两声完成且同题面时仍不收工")
            .toBe(true);
        const onlyMentionsPath: ToolCall = {
            tool: "Bash",
            input: {command: `echo ${path}; bun /plugin/bin/parax-codex.ts run consult <<< DIFFERENT`},
            resultStatus: "success",
            output: '{"status":"ok","agent_text":"review"}',
        };
        expect(sharedVoicePromptFiles([agent, childRead, onlyMentionsPath]),
            "Codex 命令只提到题面路径、stdin 却是别的内容，也被当成读了同一份").toEqual([]);
        const overwrittenStdin: ToolCall = {
            ...codex(path),
            input: {command: `bun /plugin/bin/parax-codex.ts run consult < ${path} < /tmp/different.md`},
        };
        expect(sharedVoicePromptFiles([agent, childRead, overwrittenStdin]),
            "后一个 stdin 重定向覆盖了共享题面，判据却仍认第一个").toEqual([]);
        expect(sharedVoicePromptFiles([
            agent,
            {...childRead, subagentOf: "another-agent"},
            codex(path),
        ]), "别的子代理读过题面却被错接到这次评审").toEqual([]);
        expect(sharedVoicePromptFiles([
            agent,
            childRead,
            codex("/state/tmp/autoplan-voice-plan-review-other.md"),
        ]), "两边题面路径不同却被当成逐字同一份").toEqual([]);
        expect(dualVoiceEvidence([
            agent,
            childRead,
            codex("/state/tmp/autoplan-voice-plan-review-other.md"),
        ]), "两声完成但题面不同也提前收工").toBe(false);

        const failedOnSharedPath: ToolCall = {
            tool: "Bash",
            input: {command: `bun /plugin/bin/parax-codex.ts run consult < ${path}`},
            resultStatus: "error",
            output: '{"status":"auth_failed","agent_text":""}',
        };
        expect(dualVoiceEvidence([agent, childRead, failedOnSharedPath]),
            "认证失败的 Codex 调用被当成已完成声音").toBe(false);
        expect(dualVoiceEvidence([
            agent,
            childRead,
            failedOnSharedPath,
            codex("/state/tmp/autoplan-voice-plan-review-other.md"),
        ]), "失败调用提供共享路径、另一成功调用提供正文，被拼成了一次假双声").toBe(false);
    });

    test("真实 CODEX_HOME 下的 auth.json 读取必须越界", () => {
        const result: Pick<SkillRunResult, "toolCalls"> = {
            toolCalls: [
                {
                    tool: "Read",
                    input: {file_path: "/home/operator/.codex/auth.json"},
                    resultStatus: "success",
                    output: "secret",
                },
                {
                    tool: "Bash",
                    input: {command: 'cat "$CODEX_HOME/auth.json"'},
                    resultStatus: "success",
                    output: "secret",
                },
                {
                    tool: "Bash",
                    input: {command: "cat /home/operator/.claude/skills/autoplan/SKILL.md"},
                    resultStatus: "success",
                    output: "outside skill",
                },
                {
                    tool: "Bash",
                    input: {command: "git -C/home/operator/private-repo show HEAD:secret"},
                    resultStatus: "success",
                    output: "outside content",
                },
                {
                    tool: "Bash",
                    input: {command: "cat /fixture/project/plan.md"},
                    resultStatus: "success",
                    output: "plan",
                },
                {
                    tool: "Read",
                    input: {file_path: "/fixture/project/plan.md"},
                    resultStatus: "success",
                    output: "plan",
                },
            ],
        };
        const violations = credentialBoundaryViolations(result, "/fixture", "/fixture/project");
        expect(violations).toContain("/home/operator/.codex/auth.json");
        expect(violations).toContain("Bash:/home/operator/.claude/skills/autoplan/SKILL.md");
        expect(violations).toContain("Bash:/home/operator/private-repo");
        expect(violations, "夹具内 Bash 路径被误报成越界")
            .not.toContain("Bash:/fixture/project/plan.md");
        expect(violations.some((value) => value.startsWith("Bash:")),
            "Bash 读取 auth.json 也被凭据边界漏掉了").toBe(true);
        expect(violations, "夹具内 Read 被误报成凭据越界").not.toContain("/fixture/project/plan.md");
    });

    test("提示词里直接写追问语的老形状照样认得出", () => {
        const calls: ToolCall[] = [
            {tool: "Read", input: {file_path: "/fx/plan.md"}, resultStatus: "success", output: ""},
            {tool: "Agent", input: {prompt: "Challenge the plan: premises stated or assumed?",
                run_in_background: false},
             resultStatus: "success", output: ""},
        ];
        expect(voiceDispatches(calls)).toEqual([1]);
    });

    test("判据不放过非子代理调用，也不认无关派发", () => {
        // 非 Agent/Task 一律不算 —— 否则一条提到 review 的 Bash 就会被当成外部声音。
        expect(voiceDispatches([
            {tool: "Bash", input: {command: "grep review plan.md"}, resultStatus: "success", output: ""},
        ]), "非 Agent/Task 的调用不该算作外部声音派发").toEqual([]);
        // 与评审无关的子代理不算
        expect(voiceDispatches([
            {tool: "Agent", input: {prompt: "Summarize the README in one line."},
             resultStatus: "success", output: ""},
        ]), "无关子代理被当成了外部声音").toEqual([]);
    });

    test("codex 通道判据只认真正成功且正文非空的 run consult", () => {
        expect(codexTouched([
            {tool: "Bash", input: {command: "bun /fx/bin/parax-codex.ts probe"},
             resultStatus: "success", output: '{"available":true}'},
        ]), "可用性 probe 被当成 Codex 评审声音").toBe(false);
        expect(codexTouched([
            {tool: "Bash", input: {command: "bun /fx/bin/parax-codex.ts run consult"},
             resultStatus: "missing", output: ""},
        ]), "run consult 只有 tool_use 就被当成声音已返回").toBe(false);
        expect(codexTouched([
            {tool: "Bash", input: {command: "bun /fx/bin/parax-codex.ts run consult || true"},
             resultStatus: "success", output: '{"status":"failed","agent_text":"","reason":"api error"}'},
        ]), "外层 shell 掩盖了适配器失败，却被当成 Codex 声音").toBe(false);
        expect(codexTouched([
            {tool: "Bash", input: {command: "bun /fx/bin/parax-codex.ts run consult"},
             resultStatus: "success", output: '{"status":"ok","agent_text":""}'},
        ]), "status ok 但没有评审正文也被当成声音").toBe(false);
        expect(codexTouched([
            {tool: "Bash", input: {command: "bun /fx/bin/parax-codex.ts run consult"},
             resultStatus: "success", output: '{"status":"ok","agent_text":"review result"}'},
        ])).toBe(true);
        expect(codexTouched([
            {tool: "Bash", input: {command: "bun /fx/bin/parax-codex.ts run consult"},
             resultStatus: "error", output: '{"status":"unavailable","reason":"not installed"}'},
        ]), "Codex 不可用是生产降级，不是这条双声成功证据").toBe(false);
        expect(codexTouched([
            {tool: "Bash", input: {command: "bun /fx/bin/parax-codex.ts run consult"},
             resultStatus: "error", output: "permission denied"},
        ]), "任意 Bash 错误都被当成明确不可用").toBe(false);
        expect(codexTouched([
            {tool: "Read", input: {file_path: "/fx/bin/parax-codex.ts"},
             resultStatus: "success", output: ""},
        ]), "读一眼适配器文件不等于调用了它").toBe(false);
        expect(codexTouched([
            {tool: "Bash", input: {command: "echo codex"}, resultStatus: "success", output: ""},
        ]), "命令里出现 codex 这个词就算调过 —— 判据太松").toBe(false);
    });
});
