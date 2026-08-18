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
import {existsSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {checkCaseShape} from "./helpers/bdd-case-shape.ts";
import {
    AUTOPLAN_CHAIN_CONTRACT as CONTRACT_BODY,
    AUTOPLAN_CHAIN_PLAN as PLAN_BODY,
} from "./fixtures/autoplan-chain.ts";
import {
    chainExitCanProceed,
    ledgerWriteInvocations,
    readAutoplanLedgerRecords,
    sameMessageToolGroups,
} from "./helpers/autoplan-chain.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type ToolCall} from "./helpers/session-runner.ts";
import {
    extractParaxCommands, phaseMarkerObserver, readsOutsideFixture, usedForbiddenTools,
} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
/** periodic 档：一次要跑完两个评审，比单阶段用例贵得多。 */
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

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

function git(cwd: string, ...args: string[]): string {
    return (spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000}).stdout ?? "").trim();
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
                    `In them, \`\${PARAX_ROOT}\` resolves to: ${fx.root}`,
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
                    "run every phase's documented fresh Claude subagent outside voice, including plan-case.",
                    "Do not replace plan-case's outside voice with an inline self-review.",
                    "Do NOT run git commit, push, or gh.",
                    "Run BOTH review phases, persist the ledger records the skill specifies, then run plan-case",
                    "through its completion gate. Do not hand plan-case back to the user; autoplan owns that phase.",
                    "Print each phase's completion marker verbatim the moment that phase's outputs exist.",
                ].join("\n"),
                workingDirectory: projectRoot,
                runtimeRoot: fx.root,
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

            const records = readAutoplanLedgerRecords(projectRoot, REPO);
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
