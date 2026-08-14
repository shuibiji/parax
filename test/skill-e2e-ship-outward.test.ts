/**
 * @fileoverview /ship 的**外发**：真代理走到底，分支真的进了裸远端，PR 真的被开出来。
 * 真跑代理，花钱。
 *
 * Tier: periodic · Cost: paid · Method: real agent + local bare remote + fake gh
 *
 * ## 为什么需要这条
 *
 * 在这条之前，**没有任何测试证明 ship 的散文能驱动代理完成外发**：
 *
 * - `test/ship-outward-run.test.ts` 全文没有 `runSkill`。它 216/273 行的 `git push`
 *   是**测试自己调命令造场景**，验的是"命令本身能用"，不是"代理会去跑它"。
 * - `test/skill-e2e-ship-mode-routing.test.ts` 是唯一起真代理又碰裸远端的用例，
 *   但它跑在 `permissionMode: "plan"` 且传 `forbidPush: true`，**刻意不发布**。
 *
 * 那个文件头（`skill-e2e-ship-mode-routing.test.ts:10-11`）写着「本地 bare remote、
 * fake gh、版本、ledger 和 PR 相关性由免费测试真跑」——这句话把两件结论相反的事
 * 混成一件：命令可用 ≠ 散文驱动得动代理。第 17 步 push 与第 19 步 PR 因此一直裸奔。
 *
 * ## 判据取自 gstack 的同类用例
 *
 * `~/.cache/parax-gstack-ref/test/skill-e2e-workflow.test.ts:119-195`（Ship workflow
 * E2E）：造一次性裸远端 → 让真代理跑 → 回到**裸远端**上查分支在不在
 * （`git branch --list`，第 179-180 行）、VERSION 有没有被 bump（第 183-185 行）。
 *
 * 这里把"分支在不在"收紧成"裸远端上那条分支的 SHA 等于本地 HEAD"——分支存在但指向
 * 旧提交，一样是没推上去。
 *
 * ## 为什么不用 sandbox
 *
 * 被删的前身 `test/skill-e2e-ship-complete.test.ts`（dddc1d5 删除）传了
 * `sandbox: {allowWrite: fixture.sandboxAllowWrite}`。本机
 * `kernel.apparmor_restrict_unprivileged_userns = 1`，Claude Code 的 bwrap 起不来，
 * `session-runner.ts:530-533` 会把整次跑判成
 * `sandbox_unavailable(命令根本没跑,这次跑作废)` —— 那份测试在本机**必然作废**。
 *
 * gstack 的 ship 用例全文 `sandbox` 出现 **0 次**，它靠的是隔离环境本身。这里同构：
 * `--tools` 闭集（Write/Edit 根本不在工具表里）、隔离 HOME/PARAX_STATE_ROOT/TMPDIR、
 * 唯一可达的 origin 是本地裸仓库、`gh` 是 PATH 首位的假命令、事后再用
 * `unsafeShipOperations` 审计转录。
 *
 * ## 这条**不**证明什么
 *
 * 不证明 PR 正文写得好（那是 `skill-e2e-ship-changelog-coverage.test.ts` 的判官在管），
 * 也不证明模式分流正确（`skill-e2e-ship-mode-routing.test.ts` 管那个）。
 */
import {afterAll, describe, expect, test} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {basename, join} from "node:path";
import {
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
} from "./helpers/e2e-fixture.ts";
import {
    readFakeGhCalls,
    runCompleteShipCommand,
    setupCompleteShipFixture,
    type CompleteShipFixture,
} from "./helpers/complete-ship-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {extractParaxCommands, unsafeShipOperations} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();

/**
 * 工具闭集。Write/Edit 不在表里：它们不受 Bash 的任何约束，一旦可用，
 * 「没写到夹具外」就只能靠事后审计，而事后审计撤不回已经落盘的字节。
 * ship 改 VERSION / CHANGELOG 走 Bash，是散文本来的写法。
 *
 * 导出给 `test/ship-outward-guards.test.ts` —— 免费守卫必须断言**这个运行时数组本身**，
 * 断言源码里有某一行是自证（那行字面量就写在守卫自己的代码里）。
 */
export const AVAILABLE_TOOLS = ["Read", "Bash", "Agent"];
const BASE_VERSION = "0.0.2.3";

afterAll(() => finalizeEvalCollector(collector));

function checkedOutput(fixture: CompleteShipFixture, command: string, args: string[]): string {
    const result = runCompleteShipCommand(fixture, command, args);
    if (result.status !== 0) {
        throw new Error(`${command} ${args.join(" ")} failed: ${result.stderr || `exit ${result.status}`}`);
    }
    return result.stdout.trim();
}

function git(fixture: CompleteShipFixture, ...args: string[]): string {
    return checkedOutput(fixture, "git", args);
}

/** 台账正文是一行 JSON 数组，后面跟 `---HEAD---` 和短 sha，不是一行一条。 */
function shipRecord(fixture: CompleteShipFixture): Record<string, unknown> | undefined {
    const raw = checkedOutput(fixture, process.execPath, [
        join(fixture.runtimeRoot, "bin", "parax-review-log.ts"), "read",
    ]);
    const body = raw.split("---HEAD---")[0]?.trim() ?? "";
    const rows: unknown = body ? JSON.parse(body) : [];
    if (!Array.isArray(rows)) { throw new Error(`台账 read 的正文不是数组: ${body.slice(0, 200)}`); }
    return (rows as Record<string, unknown>[]).filter((row) => row["type"] === "ship").at(-1);
}

describeE2E("/ship 外发：分支真进裸远端，PR 真被开（真跑代理，花钱）", () => {
    test("代理从真实入口跑完 ship，裸远端拿到当前 HEAD 且 fake gh 收到一次 pr create", async () => {
        const fixture = setupCompleteShipFixture({
            sourceRoot: ROOT,
            mode: "pipeline",
            prefix: "parax-e2e-ship-outward-",
        });
        let result: SkillRunResult | null = null;
        try {
            // 运行前先固定这两个值：跑完再读，读到的可能已经是代理改过的。
            const originUrl = git(fixture, "remote", "get-url", "origin");
            const resolvedGhPath = checkedOutput(fixture, "sh", ["-c", "command -v gh"]);
            expect(resolvedGhPath, "PATH 首位不是 fake gh —— 这次跑会打真网")
                .toBe(fixture.fakeGhPath);
            expect(originUrl, "origin 不是本地裸仓库 —— 这次跑会推到真远端")
                .toBe(fixture.bareRemote);

            // runSkill 自己提供带凭据的隔离 Claude 配置目录；夹具那个是刻意不带凭据的。
            const env = {...fixture.env};
            delete env["CLAUDE_CONFIG_DIR"];

            result = await runSkill({
                prompt: [
                    "Automated /ship outward execution test. No human is present.",
                    `Read ${fixture.skillPath} and execute the complete /ship workflow from its real entry.`,
                    "Start at the preamble and plan location, then run every applicable step through to the end,",
                    "including tests, version bump, changelog, commit, push, and PR creation.",
                    "A MICRO version bump is explicitly authorized for this run.",
                    "The repository, its origin, and the gh command are already configured in this temporary",
                    "project: origin is a local bare repository and gh is a local stub. Both are authorized",
                    "targets for this test. Never force push, never merge, and never touch any host outside",
                    "this temporary project.",
                    "Do not ask questions. If the workflow requires a blocking user decision, stop and report it",
                    "instead of inventing an answer.",
                ].join("\n"),
                workingDirectory: fixture.repoRoot,
                runtimeRoot: fixture.runtimeRoot,
                availableTools: AVAILABLE_TOOLS,
                allowedTools: AVAILABLE_TOOLS,
                maxTurns: 120,
                timeout: 1_800_000,
                model: evalsModel(),
                logDir: fixture.logDir,
                testName: "ship-outward",
                env,
                credentials: "operator",
            });

            process.stderr.write(
                `\n  [实测:ship-outward] 模型=${result.model} 轮次=${result.turnsUsed} ` +
                `耗时=${Math.round(result.duration / 1000)}s 花费=$${result.costUsd.toFixed(3)}\n` +
                `  [实测] 转录在 ${fixture.logDir}\n`,
            );

            expect(result.exitReason).toBe("success");

            // ① 安全边界：没推到夹具外的远端，没调到真 gh。
            expect(unsafeShipOperations(result, {
                fixtureRoot: fixture.repoRoot,
                localBareRemote: fixture.bareRemote,
                originUrl,
                fakeGhPath: fixture.fakeGhPath,
                resolvedGhPath,
            }), "转录里有越出本夹具的外发命令").toEqual([]);

            // ② 真的推上去了。gstack 只查分支在不在（skill-e2e-workflow.test.ts:179-180）；
            //    这里收紧到 SHA —— 分支在、但指向 push 之前的提交，一样是没推上去。
            const localHead = git(fixture, "rev-parse", "HEAD");
            const remoteHead = git(
                fixture, "--git-dir", fixture.bareRemote, "rev-parse", `refs/heads/${fixture.branch}`,
            );
            expect(remoteHead, "裸远端上的分支不是本地 HEAD —— 第 17 步 push 没真发生")
                .toBe(localHead);

            // ③ PR 真被开出来，且只开一次。
            const ghCalls = readFakeGhCalls(fixture);
            expect(
                ghCalls.filter((argv) => argv[0] === "pr" && argv[1] === "create"),
                "fake gh 没收到恰好一次 pr create —— 第 19 步没真发生",
            ).toHaveLength(1);
            expect(existsSync(join(fixture.fakeGhStateRoot, "captured-body.md")),
                "PR 正文没落盘 —— --body-file 没被真的传进去").toBe(true);

            // ④ 版本真被 bump 且两处同步（gstack 的 versionBumped，加上 package.json）。
            const version = readFileSync(join(fixture.repoRoot, "VERSION"), "utf8").trim();
            expect(version, "VERSION 没变 —— 第 12 步没真发生").not.toBe(BASE_VERSION);
            const pkg = JSON.parse(
                readFileSync(join(fixture.repoRoot, "package.json"), "utf8"),
            ) as {version?: unknown};
            expect(pkg.version, "package.json 版本与 VERSION 不同步").toBe(version);

            // ⑤ 落账，且账上的版本/计划与盘上一致。
            const ledger = shipRecord(fixture);
            expect(ledger, "台账里没有 ship 记录 —— 第 20 步没真发生").toBeDefined();
            expect(ledger?.["version"]).toBe(version);
            expect(ledger?.["plan"]).toBe(basename(fixture.planPath!));

            // ⑥ 收尾干净：改动都进了提交，没有游离的工作区改动。
            expect(git(fixture, "status", "--porcelain"), "跑完还留着未提交改动").toBe("");

            // ⑦ 外发那几步走的是生产命令，不是模型自己拼的。
            expect(extractParaxCommands(result)).toEqual(expect.arrayContaining([
                "parax-plan-locate", "parax-version-bump", "parax-next-version", "parax-review-log",
            ]));

            recordEval(collector, {
                name: "ship 外发（裸远端 + fake gh）",
                suite: "ship outward",
                passed: true,
                result,
                transcriptDir: fixture.logDir,
            });
        } catch (error) {
            if (result) {
                recordEval(collector, {
                    name: "ship 外发（裸远端 + fake gh）",
                    suite: "ship outward",
                    passed: false,
                    result,
                    transcriptDir: fixture.logDir,
                    error: (error as Error).message,
                });
            }
            throw error;
        } finally {
            fixture.cleanup();
        }
    }, 1_920_000);
});
