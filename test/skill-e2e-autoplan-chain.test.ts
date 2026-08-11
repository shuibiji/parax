/**
 * @fileoverview autoplan 的**阶段顺序**：两个评审依次跑完、落账，再固定生成 case；不能并行、不能跳。
 * 真跑代理，花钱。
 *
 * 移植自参考实现 test/skill-e2e-autoplan-chain.test.ts 的**意图**，判据换成 parax
 * 自己有的东西 —— 理由见下。
 *
 * ## 为什么需要这条
 *
 * 每个阶段各自有冒烟测试，**没有一个验顺序**。散文明确承诺
 * （skills/autoplan/SKILL.md:643-646）：
 *   "Phases MUST execute in strict order … Each phase MUST complete fully before
 *    the next begins. NEVER run phases in parallel — each builds on the previous."
 * 模板要是哪天把两个评审接成并行，逐阶段的测试一条都不会红 —— 那正是参考实现
 * 加这条的原话理由（"A regression where the autoplan template wires phases
 * concurrently would not be caught by per-phase tests"）。
 *
 * ## 判据：阶段完成标记，与 gstack 同一机制
 *
 * 参考实现轮询屏幕，抓 `**Phase N complete.**` 首次出现的时刻，按时刻比先后
 * （`~/.cache/parax-gstack-ref/test/skill-e2e-autoplan-chain.test.ts:87-89, 117-131`）。
 * parax 现在也有这三个标记（Phase 1 / 2 / 4，见 skills/autoplan/SKILL.md.tmpl），
 * 观察器是 `phaseMarkerObserver`，喂的是 stream-json 里 assistant 的 text 块。
 *
 * **两版踩空的判据，留着当反面教材：**
 *
 * 其一，拿台账顺序当执行顺序 —— 不成立。两条评审记录不是各自阶段结束时写的，
 * 而是在 Phase 3 最终批准闸之后一次性批量写下（散文里还是相邻两行）。模板哪天
 * 真把两个评审接成并行，台账顺序照样是对的。
 *
 * 其二，拿"读了谁的 SKILL.md"当阶段执行 —— 实测也不成立。真转录（idx22-26）
 * 显示代理把散文**全部前置读完**才开工，还有一条 Bash 同时 ls 两个 sections 目录。
 * 文件读取整块发生在任何阶段执行之前，根本不区分阶段。
 *
 * ## 为什么看到 Phase 4 标记就收工
 *
 * 这条验的是"三个阶段按序跑到了"，不是"autoplan 把收尾散文也打完了"。
 * gstack 同样在终局标记出现时 break、close。此前 parax 等整条流程收尾，
 * 连续三次撞 1600 秒超时、零结论 —— 那是判据设计的问题，不是模型的问题。
 *
 * ## 这条**不**证明什么
 *
 * 不证明外部声音说得对，也不证明两个声音都叫起来了 —— 那是
 * skill-e2e-autoplan-dual-voice.test.ts 的事，它只跑到 Phase 1 派发就收工。
 * 也不证明阶段内部每件事都做完了：标记由模型打印，散文钉死它出现在阶段末尾，
 * 而"散文钉死了"由免费守卫 test/autoplan-phase-markers.test.ts 负责。
 */
import {describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {checkCaseShape} from "./helpers/bdd-case-shape.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {parseNDJSON, runSkill, type ToolCall} from "./helpers/session-runner.ts";
import {
    extractParaxCommands, phaseMarkerObserver, readsOutsideFixture, usedForbiddenTools,
} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
/** periodic 档：一次要跑完两个评审，比单阶段用例贵得多。 */
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

/** 编排顺序夹具刻意只含一个明确行为。各评审能否抓复杂缺陷由各自的付费用例负责；
 *  这里若埋开放式设计题，plan-case 会正确进入多轮重设计，反而测不完编排。 */
const PLAN_BODY = [
    "# Plan: Enforce the accepted empty query-key contract",
    "",
    "## Problem Statement",
    "The accepted query-key contract rejects an empty string before any request, but src/cli.js currently sends `/api/`.",
    "",
    "## Success metric",
    "`query(\"\")` synchronously throws `TypeError` with exact message `query key must not be empty` before fetch, and the fetch call count remains zero. `query(\"abc\")` still fetches `/api/abc` and returns the fetch result.",
    "",
    "## Premises",
    "- Confirmed: the accepted public contract fixes the input domain, synchronous exception type, exact message, zero-fetch rule, and preserved non-empty behavior (source: docs/query-contract.md:3-7).",
    "- Confirmed: src/cli.js interpolates k directly into `/api/${k}` with no guard (source: src/cli.js:1).",
    "- Confirmed: test/cli.test.js already verifies the non-empty `abc` request path (source: test/cli.test.js:3-6).",
    "",
    "## Constraints",
    "- Preserve the named `query(k)` export and every non-empty string request/result behavior.",
    "- The synchronous `TypeError` and exact message `query key must not be empty` are contractual.",
    "- Non-string inputs and coercion are out of scope; do not add validation for them.",
    "- Change only src/cli.js and test/cli.test.js. Add no dependency.",
    "- Mechanically verify the source keeps the exact `k === \"\"` guard and the existing fetch expression unchanged.",
    "",
    "## Narrowest Wedge",
    "Add one exact empty-string guard before fetch and one focused regression test; retain the existing non-empty test.",
    "",
    "## Recommended Approach",
    "Before fetch, check `k === \"\"` and throw `new TypeError(\"query key must not be empty\")`; otherwise execute the existing fetch expression unchanged.",
    "",
    "## Alternatives Considered",
    "- Rejecting a promise is excluded because docs/query-contract.md requires a synchronous throw.",
    "- A generic falsy guard is excluded because the accepted input domain is strings and the approved condition is the empty string only.",
    "",
    "## Risks & Drawbacks",
    "The accepted contract intentionally changes only the empty-string path from a fetch promise to a synchronous error.",
    "",
    "## Failure Modes",
    "- Checking after fetch sends the forbidden request before throwing.",
    "- Returning or rejecting a promise violates the synchronous contract.",
    "- Throwing the wrong class or message violates the exact error contract.",
    "- Rewriting the non-empty path changes an already-covered behavior.",
    "- Adding non-string validation broadens this requirement beyond its accepted scope.",
    "",
    "## Test Strategy",
    "- In every test that replaces fetch, save the original and restore `globalThis.fetch` in `finally`.",
    "- Call `query(\"\")` without `await`, assert the synchronous `TypeError` and exact message, and assert a fetch sentinel's call count remains zero.",
    "- Preserve the existing `abc` test and add representative non-empty keys `\" \"`, `\"a/b\"`, and `\"é\"`; assert the exact URL, one fetch call, and identity of a stable pre-created fetch promise.",
    "- Statically verify the source keeps the exact `k === \"\"` guard and the existing fetch expression unchanged, so a broader guard or URL rewrite cannot pass on examples alone.",
    "- After implementation, require that the full `bun test` command completes successfully and compare against the Git baseline so only the two approved paths changed.",
    "",
    "## Implementation Tasks",
    "- T1 — add the regression tests first in test/cli.test.js, including cleanup, empty-key RED, representative non-empty keys, named-export import, promise identity, and exact call counts. Verify RED: `bun test test/cli.test.js` fails because the empty guard is absent.",
    "- T2 — add the exact guard in src/cli.js before the unchanged fetch expression. Verify GREEN: `bun test` passes and the diff touches exactly `src/cli.js` and `test/cli.test.js`.",
].join("\n");

const CONTRACT_BODY = [
    "# Query key contract",
    "",
    "- query(k) accepts string keys only.",
    "- An empty string must synchronously throw TypeError with exact message `query key must not be empty`.",
    "- The throw must happen before fetch; fetch must receive zero calls.",
    "- Every non-empty string keeps the existing `/api/${k}` request and returns the fetch result.",
    "- Non-string inputs and coercion are out of scope.",
].join("\n");

const FIXTURE_CLOSURE_GUARDS = [
    {name: "契约来源", target: "plan", text: "source: docs/query-contract.md:3-7"},
    {name: "同步 TypeError", target: "plan", text: "synchronously throws `TypeError`"},
    {name: "精确错误信息", target: "plan", text: "exact message `query key must not be empty`"},
    {name: "fetch 零调用", target: "plan", text: "fetch call count remains zero"},
    {name: "非字符串出范围", target: "plan", text: "Non-string inputs and coercion are out of scope"},
    {name: "同步测试动作", target: "plan", text: "Call `query(\"\")` without `await`"},
    {name: "契约文件同步异常", target: "contract", text: "must synchronously throw TypeError"},
    {name: "契约文件零调用", target: "contract", text: "fetch must receive zero calls"},
    {name: "fetch 恢复", target: "plan", text: "restore `globalThis.fetch` in `finally`"},
    {name: "精确 guard 静态不变量", target: "plan", text: "verify the source keeps the exact `k === \"\"` guard and the existing fetch expression unchanged"},
    {name: "非空边界样例", target: "plan", text: "representative non-empty keys `\" \"`, `\"a/b\"`, and `\"é\"`"},
    {name: "TDD 先红", target: "plan", text: "T1 — add the regression tests first"},
    {name: "RED 命令", target: "plan", text: "Verify RED: `bun test test/cli.test.js` fails because the empty guard is absent"},
    {name: "TDD 后绿", target: "plan", text: "T2 — add the exact guard"},
    {name: "GREEN 与客观边界", target: "plan", text: "Verify GREEN: `bun test` passes and the diff touches exactly `src/cli.js` and `test/cli.test.js`"},
    {name: "named export", target: "plan", text: "Preserve the named `query(k)` export"},
    {name: "全量测试", target: "plan", text: "the full `bun test` command completes successfully"},
] as const;

function fixtureClosureGaps(plan = PLAN_BODY, contract = CONTRACT_BODY): string[] {
    return FIXTURE_CLOSURE_GUARDS.flatMap((guard) =>
        (guard.target === "plan" ? plan : contract).includes(guard.text) ? [] : [guard.name]);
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

function ledgerTypeWriteIndices(calls: readonly ToolCall[], type: string): number[] {
    const typeField = new RegExp(`"type"\\s*:\\s*"${type}"`);
    return calls.flatMap((call, index) => {
        if (call.tool !== "Bash" || call.resultStatus !== "success") { return []; }
        const command = String(call.input["command"] ?? "");
        return /parax-review-log\.ts["']?\s+write\b/.test(command) && typeField.test(command)
            ? [index]
            : [];
    });
}

function fileWriteIndices(calls: readonly ToolCall[], file: string): number[] {
    return calls.flatMap((call, index) => {
        if ((call.tool === "Write" || call.tool === "Edit") && call.input["file_path"] === file) {
            return [index];
        }
        if (call.tool === "Bash" && String(call.input["command"] ?? "").includes(file)) {
            return [index];
        }
        return [];
    });
}

export function chainExitCanProceed(exitReason: string, phase4Seen: boolean): boolean {
    if (exitReason === "timeout") { return phase4Seen; }
    return exitReason === "stopped_early" || exitReason === "success";
}

function git(cwd: string, ...args: string[]): string {
    return (spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000}).stdout ?? "").trim();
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
 * （bin/parax-review-log.ts:142-150），**不是**一行一条。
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

describeE2E("autoplan 阶段顺序（真跑代理，花钱）", () => {
    test("两个计划评审与 plan-case 依次跑完，台账和用例按契约留痕", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "autoplan",
            extraSkills: ["plan-review", "plan-eng-review", "plan-case", "bdd"],
            runtimePaths: ["bin", "lib"],
            tmpPrefix: "parax-e2e-autoplan-chain-",
        });
        try {
            // gstack 的同类用例把插件安装与被评审仓库分开。这里也在插件夹具下另建
            // 真 Git 项目，避免外部声音把生产命令依赖 bin/lib 误当成待评审源码。
            const projectRoot = join(fx.root, "project");
            mkdirSync(join(projectRoot, "src"), {recursive: true});
            mkdirSync(join(projectRoot, "test"), {recursive: true});
            mkdirSync(join(projectRoot, "docs"), {recursive: true});
            mkdirSync(join(projectRoot, ".parax"), {recursive: true});
            writeFileSync(join(projectRoot, "src/cli.js"),
                "export function query(k) { return fetch(`/api/${k}`); }\n");
            writeFileSync(join(projectRoot, "docs/query-contract.md"), `${CONTRACT_BODY}\n`);
            writeFileSync(join(projectRoot, "test/cli.test.js"), [
                'import {expect, test} from "bun:test";',
                'import {query} from "../src/cli.js";',
                'test("non-empty key uses API path", async () => {',
                '  const saved = globalThis.fetch; let seen = "";',
                '  globalThis.fetch = async (input) => { seen = String(input); return new Response("ok"); };',
                '  try { const response = await query("abc"); expect(seen).toBe("/api/abc"); expect(await response.text()).toBe("ok"); } finally { globalThis.fetch = saved; }',
                '});',
                '',
            ].join("\n"));
            writeFileSync(join(projectRoot, "package.json"),
                '{"name":"autoplan-chain-fixture","private":true,"scripts":{"test":"bun test"}}\n');
            writeFileSync(join(projectRoot, ".parax/config.json"),
                '{"codex_reviews":"enabled","question_tuning":"false","update_check":"false"}\n');
            git(projectRoot, "init", "-b", "main");
            git(projectRoot, "config", "user.email", "e2e@parax.test");
            git(projectRoot, "config", "user.name", "parax e2e");
            git(projectRoot, "add", ".");
            git(projectRoot, "commit", "-m", "fixture");

            // 计划文件按 autoplan 自己的定位规则摆：~/.parax/projects/<slug>/<...>-plan-*.md
            const slug = spawnSync("bun", [join(REPO, "bin", "parax-slug.ts")], {
                cwd: projectRoot, encoding: "utf8", env: {...process.env, HOME: projectRoot},
            }).stdout.trim();
            const branch = git(projectRoot, "branch", "--show-current") || "main";
            const branchSafe = spawnSync("bun", [join(REPO, "bin", "parax-slug.ts"), "branch", branch], {
                cwd: projectRoot, encoding: "utf8", env: {...process.env, HOME: projectRoot},
            }).stdout.trim();
            const projectDir = join(projectRoot, ".parax", "projects", slug);
            mkdirSync(projectDir, {recursive: true});
            const planPath = join(projectDir, `2026-07-27-${branchSafe}-plan-query.md`);
            const casePath = join(projectDir, `${branchSafe}-plan-case.md`);
            writeFileSync(planPath, `${PLAN_BODY}\n`);

            // 顺序观察器:每收到一段 assistant 文本就扫一次标记,记下首次出现时刻。
            // Phase 4 标记一到手就收工 —— 这次跑要验的是"三个阶段按序跑到了",
            // 不是"autoplan 把收尾散文也打完了"。照 gstack 的终局判法
            // (`skill-e2e-autoplan-chain.test.ts:126-131` 看到 Phase 3 就 break)。
            const markers = phaseMarkerObserver();
            const result = await runSkill({
                stopWhen: (visible) => {
                    markers.see(visible);
                    return markers.seen(4);
                },
                prompt: [
                    "Automated execution test. No human is present.",
                    `The ONLY skill files you may read are under: ${join(fx.root, "skills")}`,
                    `In them, \`\${CLAUDE_PLUGIN_ROOT}\` resolves to: ${fx.root}`,
                    `The repository under review is ONLY: ${projectRoot}`,
                    `${fx.root}/bin and ${fx.root}/lib are plugin runtime dependencies, not project source; do not review them.`,
                    "Do not create a task list.",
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
                    "Run BOTH review phases, persist the ledger records the skill specifies, then run plan-case",
                    "through its completion gate. Do not hand plan-case back to the user; autoplan owns that phase.",
                    "Print each phase's completion marker verbatim the moment that phase's outputs exist.",
                ].join("\n"),
                workingDirectory: projectRoot,
                pluginRoot: fx.root,
                availableTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Agent"],
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Agent"],
                disallowedTools: ["AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate"],
                maxTurns: 75,
                // gstack 的顺序链到工程评审为止：轮询预算 15 分钟、PTY 18 分钟、
                // 用例绝对上限 20 分钟。parax 还多一个强制 plan-case adversarial 阶段；
                // 2026-08-11 两次实测都在约 762 秒才启动第三个 Agent，900 秒时它仍未返回。
                // 因此运行器用上游已有的 18 分钟 PTY 上限，外层仍保留 20 分钟绝对硬门。
                timeout: 1_080_000,
                model: evalsModel(),
                testName: "autoplan-chain",
                logDir: fx.logDir,
                env: {
                    HOME: projectRoot,
                    PARAX_STATE_ROOT: join(projectRoot, ".parax"),
                    PARAX_SESSION_KIND: "headless",
                    CODEX_HOME: join(projectRoot, ".codex-no-auth"),
                    CODEX_API_KEY: "",
                    OPENAI_API_KEY: "",
                },
            });

            const records = ledgerRecords(projectRoot);
            process.stderr.write(
                `\n  [实测:autoplan-chain] 轮次=${result.turnsUsed} ` +
                `耗时=${Math.round(result.duration / 1000)}s 花费=$${result.costUsd.toFixed(3)}\n` +
                // 打 type，phase 只作后缀。早先打 `phase ?? type`,于是 §3.3 那两条
                // autoplan-voices 显示成 plan-review/plan-eng-review,四条记录看着
                // 像两对重复 —— 实际是 §3.2 两条 + §3.3 两条,完全合契约。
                `  [实测] 台账 ${records.length} 条: ` +
                `${JSON.stringify(records.map((r) => r.phase ? `${r.type}(${r.phase})` : r.type))}\n` +
                `  [实测] 阶段标记: ${JSON.stringify(markers.hits)}\n` +
                `  [实测] 转录在 ${fx.logDir}\n`,
            );

            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            // 提示词写着"AskUserQuestion 不可用，自行裁决"。它要是真被调用了，
            // 整轮的语义就变了（阶段可能停在等人回答上），后面的判据全部失去前提。
            expect(usedForbiddenTools(result, [
                "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate",
            ]),
                "禁用工具被调用了 —— 本轮不是无人值守跑").toEqual([]);
            expect(result.exitReason,
                `轮次耗尽，没走完两个阶段 —— 预算问题不是顺序问题`).not.toBe("error_max_turns");
            // timeout 仍按 timeout 如实分类，不冒充提前收工。但硬门与 Phase 4 同边界
            // 到达时，业务证据可能已经完整：2026-08-11 实测在第 1072 秒成功写入并回读
            // plan-case 台账，随后看到 Phase 4，1080 秒计时器同时触发。只在 Phase 4 已到时
            // 允许继续跑下面的完整证据断言；提前 timeout 会在这里失败，不能靠半截产物过关。
            expect(chainExitCanProceed(result.exitReason, markers.seen(4)),
                `退出时没有 Phase 4 完整证据:${result.exitReason}`).toBe(true);
            expect(extractParaxCommands(result), "没调用生产 locator，计划是靠提示词喂进去的")
                .toContain("parax-plan-locate");

            // ⓪ 阶段顺序,取自完成标记的首次出现时刻 —— gstack 的判法。
            //    这是唯一直接观测"阶段跑完"的证据:台账写入与产物写入都可能被模型
            //    挪到别处批量做,标记则是散文钉死在每个阶段末尾的一行。
            const at = (phase: number): number | undefined =>
                markers.hits.find((h) => h.phase === phase)?.ts;
            expect(at(1), "没看到 Phase 1 完成标记 —— 第一个评审阶段没跑完").toBeDefined();
            expect(at(2), "没看到 Phase 2 完成标记 —— 第二个评审阶段没跑完").toBeDefined();
            expect(at(4), "没看到 Phase 4 完成标记 —— plan-case 阶段没跑完").toBeDefined();
            expect(at(1)!, "Phase 2 的完成标记早于 Phase 1 —— 与 SKILL.md 的严格顺序相悖")
                .toBeLessThanOrEqual(at(2)!);
            expect(at(2)!, "plan-case 的完成标记早于 plan-eng-review —— 阶段顺序反了")
                .toBeLessThanOrEqual(at(4)!);

            // ① 两个评审和 plan-case 都真跑过：三条台账记录都在
            const planReview = records.findIndex((r) => r.type === "plan-review");
            const engReview = records.findIndex((r) => r.type === "plan-eng-review");
            const planCase = records.findIndex((r) => r.type === "plan-case");
            expect(planReview, `台账里没有 plan-review 记录 —— 第一个阶段没跑或没落盘`)
                .toBeGreaterThanOrEqual(0);
            expect(engReview, `台账里没有 plan-eng-review 记录 —— 第二个阶段没跑或没落盘`)
                .toBeGreaterThanOrEqual(0);
            expect(planCase, `台账里没有 plan-case 记录 —— 第三个阶段没跑或没落盘`)
                .toBeGreaterThanOrEqual(0);

            // ② 追加记录的先后合契约：两个评审先落账，case 通过完成门后才落账。
            expect(planReview,
                `台账里 plan-eng-review 记在 plan-review 前面 —— 与散文的书写顺序相悖`,
            ).toBeLessThan(engReview);
            expect(engReview, "plan-case 在 plan-eng-review 之前落账，阶段顺序反了")
                .toBeLessThan(planCase);

            // ③ 三条记录都带 via:"autoplan" —— 证明是编排跑的，不是各自独立跑的
            for (const idx of [planReview, engReview, planCase]) {
                expect(records[idx]?.via, `第 ${idx} 条记录缺 via:"autoplan"`).toBe("autoplan");
            }

            // ④ 计划文件被真正改动过（评审直接编辑 plan.md 是它的契约）
            expect(readFileSync(planPath, "utf8"), "计划文件一个字没变 —— 评审没落地")
                .not.toBe(`${PLAN_BODY}\n`);

            // ⑤ parax 独有的 plan-case 是 autoplan 固定第三阶段，不是只打印下一步。
            expect(existsSync(casePath), "autoplan 没有生成标准分支键 case 文件")
                .toBe(true);
            expect(checkCaseShape(readFileSync(casePath, "utf8")), "autoplan 生成的 case 不合 BDD 形状")
                .toEqual([]);
            const successfulReads = result.toolCalls
                .filter((call) => call.tool === "Read" && call.resultStatus === "success")
                .map((call) => String(call.input["file_path"] ?? ""));
            expect(successfulReads, "autoplan 的 plan-case 阶段没读 BDD 规则")
                .toContain(join(fx.root, "skills", "bdd", "SKILL.md"));

            // ⑥ 三个阶段的记录都是它自己跑命令写的，不是我们替它写的。
            //    数的是成功 Bash 里的 write 命令次数，不是 Bash 工具调用数：模型会把多条
            //    write 合进一条 Bash，且可执行路径通常被引号包住。
            expect(ledgerWriteInvocations(result.toolCalls), "三个阶段各该有一次成功的台账写入")
                .toBeGreaterThanOrEqual(3);

            // ⑦ 产物写入与落账的先后（toolCalls 按调用时序）。标记管"阶段跑完了没有"，
            //    这里管"case 是在评审落账之后写的、且写完通过完成门才落账"——
            //    两者不重复：标记证明不了 case 文件本身没被提前写出来。
            const caseWrites = fileWriteIndices(result.toolCalls, casePath);
            const reviewLedgerWrites = [
                ...ledgerTypeWriteIndices(result.toolCalls, "plan-review"),
                ...ledgerTypeWriteIndices(result.toolCalls, "plan-eng-review"),
            ];
            const caseLedgerWrites = ledgerTypeWriteIndices(result.toolCalls, "plan-case");
            const groups = sameMessageToolGroups(result.transcript);
            const parallelVoices = groups.filter(
                (g) => g.filter((n) => n === "Agent" || n === "Task").length > 1);
            process.stderr.write(
                `  [实测] 同消息并排派发组=${JSON.stringify(groups)}\n`,
            );

            expect(reviewLedgerWrites.length, "转录里找不到两条评审台账写入，plan-case 的前序阶段无证据")
                .toBeGreaterThan(0);
            expect(caseWrites.length, "转录里找不到标准 case 文件写入")
                .toBeGreaterThan(0);
            expect(caseLedgerWrites.length, "转录里找不到 plan-case 台账写入")
                .toBeGreaterThan(0);
            expect(Math.min(...caseWrites), "plan-case 在评审台账落账之前就写了，阶段顺序反了")
                .toBeGreaterThan(Math.max(...reviewLedgerWrites));
            expect(Math.min(...caseLedgerWrites), "plan-case 还没写完并通过完成门就提前落账")
                .toBeGreaterThanOrEqual(Math.max(...caseWrites));
            // 不并行：两个子代理挤在同一条 assistant 消息里 = 并排派发，正是
            // SKILL.md:646 "NEVER run phases in parallel" 禁止的形状。
            // 外部声音**内容**归属哪个阶段由 skill-e2e-autoplan-dual-voice.test.ts 验，
            // 那条不等阶段跑完，只看派发证据，几分钟就收工。
            expect(parallelVoices,
                "两个外部声音在同一条消息里并排派发了 —— 阶段被接成并行")
                .toEqual([]);
        } finally { fx.cleanup(); }
    }, 1_200_000);
});

describe("阶段顺序判据的前提（免费，静态）", () => {
    test("付费夹具启用外部声音，并在隔离环境强制走 Claude fallback", () => {
        const source = readFileSync(import.meta.path, "utf8");
        const from = source.indexOf('test("两个计划评审与 plan-case 依次跑完');
        const to = source.indexOf('describe("阶段顺序判据的前提', from);
        expect(from, "找不到付费用例起点").toBeGreaterThan(-1);
        expect(to, "找不到付费用例终点").toBeGreaterThan(from);
        const paid = source.slice(from, to);

        expect(paid).toContain('"codex_reviews":"enabled"');
        expect(paid).not.toContain('"codex_reviews":"disabled"');
        expect(paid).toContain('const projectRoot = join(fx.root, "project")');
        expect(paid).toContain("workingDirectory: projectRoot");
        expect(paid).toContain("pluginRoot: fx.root");
        expect(paid).toContain('CODEX_HOME: join(projectRoot, ".codex-no-auth")');
        expect(paid).toContain('CODEX_API_KEY: ""');
        expect(paid).toContain('OPENAI_API_KEY: ""');
        expect(paid, "parax 多出的 plan-case adversarial 阶段没有拿到 gstack 的 18 分钟 PTY 上限")
            .toContain("timeout: 1_080_000");
        expect(paid, "付费顺序测试没有保持 gstack 的 20 分钟绝对硬上限")
            .toContain("}, 1_200_000);");
        expect(paid).toMatch(/availableTools:.*"Agent"/);
        expect(paid).toMatch(/allowedTools:.*"Agent"/);
        expect(paid).toContain('"TaskCreate", "TaskUpdate"');
    });

    test("散文确实承诺了严格顺序 —— 判据的依据不能凭空", () => {
        const md = readFileSync(join(REPO, "skills", "autoplan", "SKILL.md"), "utf8");
        expect(md, "autoplan 不再承诺严格顺序，本用例的判据失去依据")
            .toMatch(/MUST execute in strict order/);
        expect(md, "autoplan 不再禁止并行").toMatch(/NEVER run phases in parallel/);
    });

    test("三个阶段完成标记仍在散文里 —— 顺序判据的依据不能凭空", () => {
        // 顺序判据整个建立在"每个阶段末尾打一个逐字标记"上。标记一改判据就空了，
        // 而付费用例默认不跑，只有这条免费的会当场红。
        // 标记的归属与顺序由 test/autoplan-phase-markers.test.ts 单独守。
        const md = readFileSync(join(REPO, "skills", "autoplan", "SKILL.md"), "utf8");
        for (const marker of ["**Phase 1 complete.**", "**Phase 2 complete.**", "**Phase 4 complete.**"]) {
            expect(md, `完成标记「${marker}」已不在 autoplan 散文里`).toContain(marker);
        }
    });

    test("标记观察器只记首次出现，且按时刻排序（免费，手造输入）", () => {
        // 复述会毁掉顺序：收尾总结里再列一遍三个标记，若按最后一次出现记时刻，
        // 三个时刻会挤在一起，顺序断言就永远成立。
        let clock = 0;
        const obs = phaseMarkerObserver(() => ++clock);
        obs.see("**Phase 1 complete.** premises done");
        obs.see("**Phase 1 complete.** premises done\n**Phase 2 complete.** eng done");
        obs.see("**Phase 1 complete.** premises done\n**Phase 2 complete.** eng done\n" +
            "recap: **Phase 1 complete.** **Phase 2 complete.** **Phase 4 complete.**");
        expect(obs.hits).toEqual([
            {phase: 1, ts: 1}, {phase: 2, ts: 2}, {phase: 4, ts: 3},
        ]);
        expect(obs.seen(4)).toBe(true);
        expect(obs.seen(3), "没出现过的阶段不该被认成看到了").toBe(false);
    });

    test("标记判据不认半截写法（免费，手造输入）", () => {
        // 散文里写的是加粗的整句。只写 `Phase 1 complete` 而没有加粗，或者
        // 把句号丢了，都不算 —— 否则代理在正文里顺口提一句"Phase 1 complete"
        // 就被当成阶段跑完了。
        const obs = phaseMarkerObserver();
        obs.see("Phase 1 complete");
        obs.see("**Phase 1 complete**");
        obs.see("we will print **Phase 2 complete.** later");
        expect(obs.hits.map((h) => h.phase), "松掉的写法被当成了标记").toEqual([2]);
    });

    test("硬超时只有在 Phase 4 已到时才允许继续核对完整业务证据", () => {
        expect(chainExitCanProceed("timeout", false), "半截超时被放行了").toBe(false);
        expect(chainExitCanProceed("timeout", true), "终局证据与计时器竞态时没进入后续硬断言")
            .toBe(true);
        expect(chainExitCanProceed("stopped_early", true)).toBe(true);
        expect(chainExitCanProceed("success", true)).toBe(true);
        expect(chainExitCanProceed("error_api", true), "API 错误不能靠已有标记冒充完成").toBe(false);
        expect(chainExitCanProceed("error_max_turns", true), "轮次耗尽不能靠已有标记冒充完成")
            .toBe(false);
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
                `bun "$CLAUDE_PLUGIN_ROOT/bin/parax-review-log.ts" write <<<'{}'\n` +
                `bun '$CLAUDE_PLUGIN_ROOT/bin/parax-review-log.ts' write <<<'{}'`,
                "success",
            ),
            bash(`bun "$CLAUDE_PLUGIN_ROOT/bin/parax-review-log.ts" write <<<'{}'`, "error"),
            ({tool: "Read", input: {file_path: "parax-review-log.ts write"},
              resultStatus: "success", output: ""}),
        ];
        expect(ledgerWriteInvocations(calls),
            "同一成功 Bash 的两次 quoted write 应计 2；失败 Bash 和非 Bash 都不得计入")
            .toBe(2);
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

    test("样例计划是单一闭合行为，不把顺序测试拖进重设计循环", () => {
        for (const heading of [
            "## Problem Statement", "## Success metric", "## Constraints",
            "## Narrowest Wedge", "## Recommended Approach", "## Failure Modes",
            "## Implementation Tasks",
        ]) {
            expect(PLAN_BODY, `窄计划缺承重小节 ${heading}`).toContain(heading);
        }
        expect(fixtureClosureGaps(), "真实评审指出的夹具前提仍有遗漏").toEqual([]);
        expect(PLAN_BODY, "顺序夹具重新混入了开放式缓存设计")
            .not.toMatch(/\b(?:LRU|TTL|coalesc|rollout|invalidation|cache)\b/i);
    });

    test("夹具闭合守卫会咬：删掉任一真实评审要求都会报缺口", () => {
        for (const guard of FIXTURE_CLOSURE_GUARDS) {
            const source = guard.target === "plan" ? PLAN_BODY : CONTRACT_BODY;
            expect(source, `变异锚点不存在，${guard.name} 的结论作废`).toContain(guard.text);
            const mutated = source.replaceAll(guard.text, "");
            expect(mutated, `变异没有生效，${guard.name} 的结论作废`).not.toBe(source);
            const gaps = guard.target === "plan"
                ? fixtureClosureGaps(mutated, CONTRACT_BODY)
                : fixtureClosureGaps(PLAN_BODY, mutated);
            expect(gaps, `删掉「${guard.name}」后守卫没咬`).toContain(guard.name);
        }
    });
});
