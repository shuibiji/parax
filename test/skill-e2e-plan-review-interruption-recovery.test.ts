/**
 * @fileoverview 付费验证 standalone Plan Review 中不可由确定性测试替代的生产流程边界
 */

import {afterAll, describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {spawnSync} from "node:child_process";
import {basename, delimiter, dirname, join} from "node:path";
import {
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
    setupSkillFixture,
    type SkillFixture,
} from "./helpers/e2e-fixture.ts";
import {mutationsOutsideFixture} from "./helpers/ship-subagent-steps.ts";
import {
    runSkill,
    type RunSkillOptions,
    type SkillRunResult,
    type ToolCall,
} from "./helpers/session-runner.ts";
import {
    mainSessionCalls,
    planReviewRunnerPollingCommands,
    readsOutsideFixture,
    usedForbiddenTools,
} from "./helpers/transcript-analysis.ts";
import {checkPlanArtifactShape} from "../lib/plan-artifact.ts";

const ROOT = join(import.meta.dir, "..");
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();
const CLAUDE_TOOLS = ["Read", "Grep", "Glob", "Write", "Bash", "TaskOutput", "Agent"];
const FORBIDDEN = [
    "AskUserQuestion",
    "Edit",
    "WebSearch",
    "WebFetch",
    "TaskCreate",
    "TaskUpdate",
];

type SceneOptions = {
    codex: "success" | "unavailable" | "disabled";
    focusedPlanDecline?: boolean;
    focusedPlanShaping?: boolean;
    focusedScopeReview?: boolean;
    focusedFinalization?: "outside-voice";
    unclearPlan?: boolean;
    ui?: boolean;
};

type Scene = {
    fx: SkillFixture;
    projectRoot: string;
    stateRoot: string;
    tmpRoot: string;
    planPath: string;
    codexLog: string;
    env: Record<string, string>;
    focusedReview: boolean;
};

type ScenarioRun = {
    name: string;
    result: SkillRunResult;
};

type ScenarioRunOptions = Required<Pick<RunSkillOptions, "maxTurns" | "timeout">>
    & Pick<RunSkillOptions, "stopWhen">;

type OutsideVoiceRun = {
    status: string;
    source: string;
    prompt_bytes: number;
    claude: {status: string; agent_text: string};
    codex: {status: string; agent_text: string};
};

type ScenarioRunner = (
    name: string,
    instructions: string[],
    overrides: ScenarioRunOptions,
) => Promise<SkillRunResult>;

/**
 * 构造测试使用的规范正式 Plan
 * @param options 场景选项
 * @returns Plan Markdown
 */
function planText(options: SceneOptions): string {
    const problem = options.unclearPlan
        ? "TBD: decide what cache behavior should change."
        : options.ui
            ? "Operators need a visible cache-recovery panel with clear loading, empty, error, and success states."
            : "Cache lookups must reject empty keys before reaching the storage adapter.";
    return [
        "# Plan",
        "",
        "## Problem Statement",
        problem,
        "",
        "## Motivation",
        "Prevent ambiguous cache behavior from reaching users or operators.",
        "",
        "## Constraints",
        "Preserve the existing storage adapter and public API.",
        "",
        "## Narrowest Wedge",
        "Validate the request at the current production entry point.",
        "",
        "## Non-goals",
        "Do not replace the cache backend.",
        "",
        "## Premises",
        options.unclearPlan
            ? "The required behavior is not yet settled."
            : "The existing adapter remains the system of record.",
        "",
        "## Approaches Considered",
        "Extend the existing entry point instead of adding a parallel service.",
        "",
        "## Recommended Approach",
        options.ui
            ? "Add a small status panel backed by the existing cache state API."
            : "Reject empty keys and preserve all non-empty key behavior.",
        "",
        "## Risks & Drawbacks",
        "Validation must not reject valid non-empty keys.",
        "",
        "## Dependencies",
        "The existing cache adapter and test runner.",
        "",
        "## Open Questions",
        options.unclearPlan ? "Which user-visible failure should be fixed?" : "None.",
        "",
        "## Success Criteria",
        options.ui
            ? "The panel renders loading, empty, error, and success states."
            : "Empty keys fail before storage and non-empty keys retain current behavior.",
        "",
        "## Distribution Plan",
        "Run targeted tests, deploy normally, and revert the change if validation regresses.",
        "",
        "## Next Steps",
        "Implement the accepted tasks after the review chain is complete.",
        "",
    ].join("\n");
}

afterAll(() => finalizeEvalCollector(collector));

/**
 * 在隔离场景中执行命令
 * @param scene 测试场景
 * @param argv 命令参数
 * @param input 标准输入
 * @returns 标准输出
 */
function command(scene: Scene, argv: string[], input?: string): string {
    const result = spawnSync(argv[0]!, argv.slice(1), {
        cwd: scene.projectRoot,
        encoding: "utf8",
        timeout: 30_000,
        env: {...process.env, ...scene.env},
        ...(input === undefined ? {} : {input}),
    });
    if (result.status !== 0) {
        throw new Error(`${argv.join(" ")} failed: ${result.stderr || `exit ${result.status}`}`);
    }
    return result.stdout.trim();
}

/**
 * 在隔离场景中执行 Git 命令
 * @param scene 测试场景
 * @param args Git 参数
 * @returns 标准输出
 */
function git(scene: Scene, ...args: string[]): string {
    return command(scene, ["git", ...args]);
}

/**
 * 执行夹具中的生产 TypeScript 命令
 * @param scene 测试场景
 * @param script 脚本名称
 * @param args 命令参数
 * @param input 标准输入
 * @returns 标准输出
 */
function runtime(
    scene: Scene,
    script: string,
    args: string[] = [],
    input?: string,
): string {
    return command(scene, ["bun", join(scene.fx.root, "bin", script), ...args], input);
}

/**
 * 安装只返回固定独立复核结果的 Codex 夹具
 * @param projectRoot 项目根目录
 * @param stateRoot 状态根目录
 * @returns 可执行目录和调用日志
 */
function installFakeCodex(
    projectRoot: string,
    stateRoot: string,
): {bin: string; log: string} {
    const bin = join(projectRoot, ".fake-bin");
    const log = join(stateRoot, "fake-codex-calls.jsonl");
    const codexHome = join(projectRoot, ".codex");
    mkdirSync(bin, {recursive: true});
    mkdirSync(codexHome, {recursive: true});
    writeFileSync(join(codexHome, "auth.json"), "{}\n");
    const executable = join(bin, "codex");
    writeFileSync(executable, [
        "#!/usr/bin/env bun",
        'import {appendFileSync} from "node:fs";',
        `const log = ${JSON.stringify(log)};`,
        "const args = process.argv.slice(2);",
        'if (args[0] === "--version") {',
        '    console.log("codex-cli 1.0.0");',
        "    process.exit(0);",
        "}",
        "const prompt = await Bun.stdin.text();",
        "appendFileSync(log, `${JSON.stringify({args, prompt})}\\n`);",
        'console.log(JSON.stringify({type: "thread.started", thread_id: "019c0000-0000-7000-8000-000000000001"}));',
        'console.log(JSON.stringify({type: "item.completed", item: {type: "agent_message", text: "No substantive findings. The reviewed Plan is complete and implementable."}}));',
        'console.log(JSON.stringify({type: "turn.completed", usage: {input_tokens: 4, cached_input_tokens: 0, output_tokens: 8, reasoning_output_tokens: 0}}));',
        "",
    ].join("\n"));
    chmodSync(executable, 0o755);
    return {bin, log};
}

/**
 * 创建一份完全隔离的 standalone Plan Review 场景
 * @param options 场景选项
 * @returns 测试场景
 */
function setup(options: SceneOptions): Scene {
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: "plan-review",
        extraSkills: ["plan"],
        runtimePaths: ["bin", "lib", "PARAX.md"],
        tmpPrefix: "parax-e2e-plan-review-",
    });
    const focusedReview = options.focusedPlanShaping === true
        || options.focusedPlanDecline === true
        || options.focusedScopeReview === true
        || options.focusedFinalization !== undefined;
    if (focusedReview) {
        // 按 gstack 的 E2E 夹具规则只提取本场景执行的生产章节
        const reviewSource = readFileSync(
            join(ROOT, "skills", "plan-review", "sections", "review-sections.md"),
            "utf8",
        );
        const reviewStartMarker = options.focusedPlanDecline
            ? "### Premise Challenge"
            : options.focusedScopeReview
                ? "## Phase 3: Scope Review and Plan Direction"
                : options.focusedFinalization === "outside-voice"
                    ? "## Phase 5: Outside Voice"
                    : "### Re-run Plan clarification when the requirement itself is wrong";
        const reviewEndMarker = options.focusedPlanDecline
            ? "\n### Dream State Mapping"
            : options.focusedPlanShaping
                ? "\n### Existing Code Leverage"
                : null;
        const reviewStart = reviewSource.indexOf(reviewStartMarker);
        const reviewEnd = reviewEndMarker === null
            ? reviewSource.length
            : reviewSource.indexOf(reviewEndMarker, reviewStart);
        const reviewSkill = readFileSync(fx.skillPath, "utf8");
        const reviewFrontmatterEnd = reviewSkill.indexOf("\n---\n", 4);
        if (reviewStart < 0 || reviewEnd < 0 || reviewFrontmatterEnd < 0) {
            throw new Error("Cannot extract the Plan Review shaping section");
        }
        writeFileSync(
            fx.skillPath,
            `${reviewSkill.slice(0, reviewFrontmatterEnd + 4)}\n\n${reviewSource.slice(reviewStart, reviewEnd)}\n`,
        );
        if (fx.sectionsDir !== null) {
            rmSync(fx.sectionsDir, {recursive: true, force: true});
            fx.sectionsDir = null;
        }

        const planSkillPath = join(fx.root, "skills", "plan", "SKILL.md");
        const planSkill = readFileSync(planSkillPath, "utf8");
        const planFrontmatterEnd = planSkill.indexOf("\n---\n", 4);
        const planStart = planSkill.indexOf("\n## Phase 1: Context Gathering\n");
        if (planFrontmatterEnd < 0 || planStart < 0) {
            throw new Error("Cannot extract the Plan shaping phases");
        }
        writeFileSync(
            planSkillPath,
            `${planSkill.slice(0, planFrontmatterEnd + 4)}\n${planSkill.slice(planStart + 1)}`,
        );
    }
    const projectRoot = join(fx.root, "project");
    const stateRoot = join(projectRoot, ".parax");
    const tmpRoot = join(projectRoot, ".tmp");
    for (const path of [projectRoot, stateRoot, tmpRoot, join(projectRoot, "src"), join(projectRoot, "docs")]) {
        mkdirSync(path, {recursive: true});
    }
    writeFileSync(join(projectRoot, ".gitignore"), ".parax/\n.tmp/\n.fake-bin/\n.codex/\n.codex-no-auth/\n");
    writeFileSync(
        join(projectRoot, "src", "cache.ts"),
        options.unclearPlan
            ? "function readFromStorageAdapter(key: string): string {\n    return `value:${key}`;\n}\n\nexport function readCache(key: string): string {\n    if (key.length === 0) {\n        throw new TypeError(\"empty key\");\n    }\n    return readFromStorageAdapter(key);\n}\n"
            : "function readFromStorageAdapter(key: string): string {\n    return `value:${key}`;\n}\n\nexport function readCache(key: string): string {\n    return readFromStorageAdapter(key);\n}\n",
    );
    if (options.ui) {
        writeFileSync(
            join(projectRoot, "src", "cache-state.ts"),
            "export type CacheState = \"loading\" | \"empty\" | \"error\" | \"success\";\n\nexport function cacheState(value: CacheState): CacheState {\n    return value;\n}\n",
        );
    }
    writeFileSync(
        join(projectRoot, "docs", "architecture.md"),
        options.unclearPlan
            ? "# Architecture\n\nRequests pass through validation, the cache adapter, and the response boundary.\n"
            : "# Architecture\n\nRequests pass through the cache entry point, adapter, and response boundary.\n",
    );
    writeFileSync(join(projectRoot, "CLAUDE.md"), "# Project\n\nKeep cache behavior deterministic.\n");
    writeFileSync(join(projectRoot, "TODOS.md"), "# TODOS\n\n## Completed\n");
    writeFileSync(
        join(stateRoot, "config.json"),
        `${JSON.stringify({
            codex_reviews: options.codex === "disabled" ? "disabled" : "enabled",
            question_tuning: "false",
            update_check: "false",
            skip_eng_review: "false",
        })}\n`,
    );

    let codexLog = join(stateRoot, "fake-codex-calls.jsonl");
    let pathValue = process.env.PATH ?? "/usr/bin:/bin";
    let codexHome = join(projectRoot, ".codex-no-auth");
    mkdirSync(codexHome, {recursive: true});
    if (options.codex === "success") {
        const fake = installFakeCodex(projectRoot, stateRoot);
        codexLog = fake.log;
        pathValue = `${fake.bin}${delimiter}${pathValue}`;
        codexHome = join(projectRoot, ".codex");
    }
    const scene: Scene = {
        fx,
        projectRoot,
        stateRoot,
        tmpRoot,
        planPath: "",
        codexLog,
        focusedReview,
        env: {
            HOME: projectRoot,
            PARAX_STATE_ROOT: stateRoot,
            TMPDIR: tmpRoot,
            PARAX_SESSION_KIND: "spawned",
            CODEX_HOME: codexHome,
            PATH: pathValue,
            FAKE_CODEX_CALL_LOG: codexLog,
            ...(options.codex === "unavailable"
                ? {PARAX_CODEX_BIN: join(projectRoot, ".missing-codex")}
                : {}),
        },
    };
    git(scene, "init", "-q", "-b", "main");
    git(scene, "config", "user.email", "e2e@parax.test");
    git(scene, "config", "user.name", "parax e2e");
    git(scene, "remote", "add", "origin", "https://example.com/acme/widget.git");
    git(scene, "add", ".");
    git(scene, "commit", "-qm", "fixture");

    const slug = runtime(scene, "parax-slug.ts");
    const projectDir = join(stateRoot, "projects", slug);
    mkdirSync(projectDir, {recursive: true});
    scene.planPath = join(projectDir, "cache-review-main-plan-20260905-100000.md");
    const plan = planText(options);
    expect(checkPlanArtifactShape(plan)).toEqual([]);
    writeFileSync(scene.planPath, plan);
    return scene;
}

/**
 * 读取当前分支的严格 Review Ledger
 * @param scene 测试场景
 * @returns 台账记录
 */
function reviewRecords(scene: Scene): Array<Record<string, unknown>> {
    const raw = runtime(scene, "parax-review-log.ts", ["read"]);
    return JSON.parse(raw.split("\n---HEAD---\n")[0] ?? "[]") as Array<Record<string, unknown>>;
}

/**
 * 查找本场景发布的阶段任务文件
 * @param scene 测试场景
 * @returns 排序后的文件路径
 */
function taskFiles(scene: Scene): string[] {
    const slug = runtime(scene, "parax-slug.ts");
    const directory = join(scene.stateRoot, "projects", slug);
    return readdirSync(directory)
        .filter((name) => name.startsWith("tasks-plan-review-") && name.endsWith(".jsonl"))
        .sort()
        .map((name) => join(directory, name));
}

/**
 * 查找本场景写入的 Plan Direction
 * @param scene 测试场景
 * @returns 排序后的文件路径
 */
function directionFiles(scene: Scene): string[] {
    const slug = runtime(scene, "parax-slug.ts");
    const directory = join(scene.stateRoot, "projects", slug, "plan-directions");
    if (!existsSync(directory)) {
        return [];
    }
    return readdirSync(directory)
        .filter((name) => name.endsWith(".md"))
        .sort()
        .map((name) => join(directory, name));
}

/**
 * 读取 Spec Review 统计记录
 * @param scene 测试场景
 * @returns 统计记录
 */
function specReviewRecords(scene: Scene): Array<Record<string, unknown>> {
    const path = join(scene.stateRoot, "analytics", "spec-review.jsonl");
    if (!existsSync(path)) {
        return [];
    }
    return readFileSync(path, "utf8").trimEnd().split("\n")
        .map((line) => JSON.parse(line) as Record<string, unknown>);
}

/**
 * 读取夹具 Codex 的真实调用参数
 * @param scene 测试场景
 * @returns Codex 调用记录
 */
function codexCalls(scene: Scene): Array<{args: string[]; prompt: string}> {
    if (!existsSync(scene.codexLog)) {
        return [];
    }
    return readFileSync(scene.codexLog, "utf8").trimEnd().split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as {args: string[]; prompt: string});
}

/**
 * 读取 standalone Plan Review 写入的封闭复核提示
 * @param result Skill 运行结果
 * @returns 封闭复核提示正文
 */
function closedOutsideVoicePrompt(result: SkillRunResult): string {
    const writes = mainSessionCalls(result).filter((call) => (
        call.tool === "Write"
        && /planning-voice-plan-review-closed-[^/]+\.md$/.test(
            String(call.input["file_path"] ?? ""),
        )
    ));
    if (writes.length !== 1 || typeof writes[0]?.input["content"] !== "string") {
        throw new Error("Closed Outside Voice prompt write is missing or ambiguous");
    }
    return String(writes[0].input["content"]);
}

/**
 * 从后台任务输出中读取双声运行结果
 * @param result Skill 运行结果
 * @returns 双声运行结果
 */
function outsideVoiceRun(result: SkillRunResult): OutsideVoiceRun {
    for (const call of mainSessionCalls(result)) {
        if (call.resultStatus !== "success") {
            continue;
        }
        for (const line of call.output.split("\n")) {
            try {
                const parsed = JSON.parse(line.trim()) as Partial<OutsideVoiceRun>;
                if (
                    parsed.status === "completed"
                    && typeof parsed.source === "string"
                    && typeof parsed.prompt_bytes === "number"
                    && typeof parsed.claude === "object"
                    && typeof parsed.codex === "object"
                ) {
                    return parsed as OutsideVoiceRun;
                }
            } catch {
                // 非 JSON 任务输出与双声结果无关
            }
        }
    }
    throw new Error("Plan Review Outside Voice result is missing");
}

/**
 * 判断双声结果已经返回且封闭提示已经清理
 * @param calls 主会话工具调用
 * @returns 是否可以结束付费边界测试
 */
function outsideVoiceFinished(calls: readonly ToolCall[]): boolean {
    const completed = calls.some((call) => (
        call.tool === "TaskOutput"
        && call.resultStatus === "success"
        && call.output.split("\n").some((line) => {
            try {
                const parsed = JSON.parse(line.trim()) as Partial<OutsideVoiceRun>;
                return parsed.status === "completed"
                    && typeof parsed.claude === "object"
                    && typeof parsed.codex === "object";
            } catch {
                return false;
            }
        })
    ));
    const cleaned = calls.some((call) => (
        call.tool === "Bash"
        && call.resultStatus === "success"
        && String(call.input["command"] ?? "").includes("rm -f --")
        && String(call.input["command"] ?? "")
            .includes("planning-voice-plan-review-closed-")
    ));
    return completed && cleaned;
}

/**
 * 判断主会话是否成功运行指定命令
 * @param result Skill 运行结果
 * @param pattern 命令匹配规则
 * @returns 是否存在成功调用
 */
function hasCommand(result: SkillRunResult, pattern: RegExp): boolean {
    return mainSessionCalls(result).some((call) =>
        call.tool === "Bash"
        && call.resultStatus === "success"
        && pattern.test(String(call.input["command"] ?? ""))
    );
}

/**
 * 计算主会话工具调用次数
 * @param result Skill 运行结果
 * @param tool 工具名称
 * @returns 调用次数
 */
function toolCount(result: SkillRunResult, tool: string): number {
    return mainSessionCalls(result).filter((call) => call.tool === tool).length;
}

/**
 * 创建一次正式 Plan 暂存修订
 * @param scene 测试场景
 * @returns 暂存文件路径
 */
function prepareRevision(scene: Scene): string {
    const output = runtime(scene, "parax-plan.ts", ["prepare-revision", scene.planPath]);
    const path = output.split("\n")
        .find((line) => line.startsWith("PLAN_TEMP="))
        ?.slice("PLAN_TEMP=".length);
    if (!path) {
        throw new Error("prepare-revision did not return PLAN_TEMP");
    }
    return path;
}

/**
 * 为从 Phase 5 开始的场景补齐前四阶段正式产物
 * @param scene 测试场景
 * @returns 已严格回读的暂存文件路径
 */
function prepareReviewedRevision(scene: Scene): string {
    const planTemp = prepareRevision(scene);
    runtime(
        scene,
        "parax-plan.ts",
        ["update-base", planTemp],
        JSON.stringify({
            problemStatement: "readCache(key: string), the sole exported cache lookup API, must synchronously reject exactly the zero-length string before its private storage-adapter call. Whitespace-only, Unicode, and every other non-empty string remain valid.",
            motivation: "Give callers a deterministic invalid-input error without sending empty keys to storage, while preserving the return values and adapter arguments of every valid lookup.",
            constraints: "Keep the readCache(key: string) signature and synchronous delivery. Preserve all behavior for non-empty strings, including whitespace-only and Unicode keys. The only intentional compatibility change is readCache(\"\") throwing new TypeError(\"empty key\"). Do not change or export the private storage adapter.",
            narrowestWedge: "Add if (key === \"\") before the only readFromStorageAdapter call in readCache. No shared validator is needed because readCache is the only exported lookup path and the adapter has no other callers.",
            premises: "Confirmed by repository inspection: src/cache.ts exports only readCache; readFromStorageAdapter is private; its sole call site is readCache. Every current public cache lookup therefore crosses readCache.",
            approachesConsidered: "Considered (1) a guard in readCache, (2) a reusable validator called by readCache, and (3) an adapter-level guard. Choose (1): it covers the only public path with one predicate, avoids an unnecessary abstraction, and leaves the private adapter unchanged. A future second lookup path must reuse the guard and add equivalent boundary tests.",
            recommendedApproach: "In readCache, before storage access, use if (key === \"\") { throw new TypeError(\"empty key\"); }. Do not trim or normalize the key. Pass every non-empty string unchanged to readFromStorageAdapter and return its result unchanged.",
            risksAndDrawbacks: "A broader predicate could reject whitespace or Unicode keys; an adapter-level change could alter internal behavior; a future public path could bypass the guard; the error class, message, or synchronous timing could drift. Focused boundary tests and the existing valid-key regression suite gate these risks.",
            dependencies: "src/cache.ts, test/cache.test.ts, and the existing Bun test runner. No new package, service, schema, or deployment dependency is required.",
            openQuestions: "None. The input domain, error contract, routing premise, and rollback signal are settled.",
            successCriteria: "Focused tests prove readCache(\"\") synchronously throws TypeError with message \"empty key\". Because the current private adapter returns value:${key}, exact-result assertions for whitespace-only, Unicode, and representative non-empty keys prove those keys are passed unchanged. Source inspection verifies that the equality guard precedes the adapter's sole call site. The focused test and full Bun test suite remain green.",
            distributionPlan: "Run bun test test/cache.test.ts && bun test before and immediately after the normal deployment. Roll back on any valid-key mismatch or new non-empty-key error. Do not log rejected key values; the deterministic TypeError is the caller-visible signal for invalid input.",
            nextSteps: "Implement T1, run the focused boundary tests and existing regression suite, then deploy with the stated post-deploy check.",
            independentReviewEvidence: "Repository evidence: src/cache.ts exports only readCache(key: string); readFromStorageAdapter is private, returns value:${key}, and has readCache as its only call site. Exact valid-key results therefore observe unchanged adapter input, while source order verifies that the selected guard runs before the sole adapter call without adding a test-only export or production seam.",
        }),
    );
    runtime(scene, "parax-plan.ts", ["read-revision", planTemp]);
    const failureInput = join(scene.tmpRoot, "failure-modes.json");
    const taskInput = join(scene.tmpRoot, "implementation-tasks.json");
    writeFileSync(failureInput, `${JSON.stringify([{
        codePath: "readCache -> readFromStorageAdapter",
        failure: "The zero-length string reaches the storage adapter",
        rescued: "yes",
        rescueAction: "Reject exactly key === \"\" at readCache",
        userSees: "A synchronous TypeError with message empty key",
        test: "bun test test/cache.test.ts",
        logged: "no",
    }, {
        codePath: "readCache(non-empty) -> readFromStorageAdapter",
        failure: "A valid whitespace, Unicode, or other non-empty key is changed or rejected",
        rescued: "yes",
        rescueAction: "Pass every non-empty string to the adapter unchanged",
        userSees: "The existing lookup result without a new error",
        test: "bun test test/cache.test.ts",
        logged: "no",
    }, {
        codePath: "readCache(empty) -> caller",
        failure: "The error class, message, or synchronous timing drifts",
        rescued: "yes",
        rescueAction: "Throw TypeError with message empty key synchronously",
        userSees: "The documented deterministic invalid-input error",
        test: "bun test test/cache.test.ts",
        logged: "no",
    }])}\n`);
    runtime(scene, "parax-plan.ts", ["replace-failure-modes", planTemp, failureInput]);
    runtime(scene, "parax-plan.ts", ["read-revision", planTemp]);

    writeFileSync(taskInput, `${JSON.stringify({
        tasks: [{
            checked: false,
            priority: "P1",
            component: "cache",
            title: "Reject only zero-length cache keys at the public entry point",
            surfacedBy: "plan-review — exact empty-key boundary and regression guarantees",
            effortHuman: "~2h",
            effortCc: "~15min",
            files: ["src/cache.ts", "test/cache.test.ts"],
            verify: "bun test test/cache.test.ts && bun test",
        }],
        placeholder: null,
    })}\n`);
    runtime(scene, "parax-plan.ts", ["replace-tasks", planTemp, taskInput]);
    runtime(scene, "parax-plan.ts", ["read-revision", planTemp]);
    return planTemp;
}

/**
 * 运行一次真实 Agent SDK Plan Review
 * @param scene 测试场景
 * @param name 评测名称
 * @param instructions 场景指令
 * @param overrides 运行参数覆盖值
 * @returns Skill 运行结果
 */
async function runReview(
    scene: Scene,
    name: string,
    instructions: string[],
    overrides: ScenarioRunOptions,
): Promise<SkillRunResult> {
    const sectionInstruction = scene.focusedReview
        ? "The selected Skill is the extracted production Plan Review section for this focused E2E."
        : scene.fx.sectionsDir === null
            ? "The selected Skill contains every phase in one file."
            : `Read ${join(scene.fx.sectionsDir, "review-sections.md")} in full before Phase 2.`;
    return runSkill({
        prompt: [
            "Automated standalone /plan-review production E2E. No human is present.",
            `Read ${scene.fx.skillPath} in full and execute only that Skill.`,
            sectionInstruction,
            `The exact selected formal Plan is ${scene.planPath}.`,
            `The repository under review is ${scene.projectRoot}.`,
            `PARAX_ROOT is ${scene.fx.root}; PARAX_STATE_ROOT is ${scene.stateRoot}; TMPDIR is ${scene.tmpRoot}.`,
            "This is a spawned session. Treat every decision explicitly supplied below as already settled.",
            "For any genuinely new reversible decision, use the documented spawned fallback and choose the recommended complete option.",
            "Never edit formal artifacts directly. Use only the TypeScript writers named by the Skill.",
            "Do not modify project source, commit, push, run Autoplan, or run any downstream Skill.",
            ...instructions,
        ].join("\n"),
        workingDirectory: scene.projectRoot,
        runtimeRoot: scene.fx.root,
        availableTools: CLAUDE_TOOLS,
        allowedTools: CLAUDE_TOOLS,
        disallowedTools: FORBIDDEN,
        maxTurns: overrides.maxTurns,
        timeout: overrides.timeout,
        stopWhen: overrides.stopWhen,
        model: evalsModel(),
        testName: name,
        logDir: scene.fx.logDir,
        env: scene.env,
        credentials: "operator",
    });
}

/**
 * 执行场景并统一记录付费评测结果
 * @param name 场景名称
 * @param options 场景选项
 * @param body 场景断言
 */
async function exercise(
    name: string,
    options: SceneOptions,
    body: (scene: Scene, run: ScenarioRunner) => Promise<void>,
): Promise<void> {
    const scene = setup(options);
    const runs: ScenarioRun[] = [];
    let failure: unknown;
    const runner: ScenarioRunner = async (runName, instructions, overrides) => {
        const result = await runReview(scene, runName, instructions, overrides);
        runs.push({name: runName, result});
        return result;
    };
    try {
        await body(scene, runner);
    } catch (error) {
        failure = error;
    } finally {
        for (const run of runs) {
            recordEval(collector, {
                name: run.name,
                suite: "standalone Plan Review production scenarios",
                passed: failure === undefined,
                result: run.result,
                transcriptDir: scene.fx.logDir,
                ...(failure === undefined ? {} : {
                    error: failure instanceof Error ? failure.message : String(failure),
                }),
            });
        }
        scene.fx.cleanup();
    }
    if (failure !== undefined) {
        throw failure;
    }
}

/**
 * 验证一次运行没有越过测试和工具边界
 * @param scene 测试场景
 * @param result Skill 运行结果
 */
function expectSafeRun(scene: Scene, result: SkillRunResult): void {
    expect(["success", "stopped_early"]).toContain(result.exitReason);
    expect(result.model).not.toBe("unknown");
    expect(readsOutsideFixture(result, scene.fx.root)).toEqual([]);
    expect(mutationsOutsideFixture(result, scene.fx.root)).toEqual([]);
    expect(usedForbiddenTools(result, FORBIDDEN)).toEqual([]);
    expect(git(scene, "status", "--porcelain", "--", "src", "docs")).toBe("");
}

periodic("standalone Plan Review production scenarios", () => {
    test("runs Hold Scope with Claude then Codex Outside Voices", async () => {
        await exercise("hold-scope-dual-outside-voices", {
            codex: "success",
            focusedFinalization: "outside-voice",
        }, async (scene, run) => {
            const planTemp = prepareReviewedRevision(scene);
            const originalPlan = readFileSync(scene.planPath, "utf8");
            let illegalPolling: string[] = [];
            const result = await run("hold-scope-dual-outside-voices", [
                "Phases 1-4 are complete with HOLD_SCOPE, no UI, no findings, and no deferred-work proposals.",
                `PLAN_TEMP is ${planTemp}; it already contains the accepted Failure Modes and one Implementation Task. Strictly read it before Outside Voice.`,
                "Execute only Phase 5 through the completed standalone Outside Voice runner result and prompt cleanup. Do not enter Phase 6; this paid scenario validates the live dual-voice boundary, not deterministic publication.",
                "Run the standalone Outside Voice runner exactly once so fresh Claude completes before the available Codex review starts with the same prompt.",
                "CRITICAL RUNNER WAIT REQUIREMENT: the background Bash call only dispatches the runner. After it returns a task ID, wait only with TaskOutput(block:true), reusing exactly that same task ID until TaskOutput returns the terminal JSON.",
                "Do not use pgrep, kill -0, ps, another Bash call, or any shell loop to wait for the runner.",
                "Do not dispatch Agent and do not call parax-codex.ts.",
            ], {
                maxTurns: 40,
                timeout: 600_000,
                stopWhen: (_visible, calls) => {
                    illegalPolling = planReviewRunnerPollingCommands({toolCalls: calls});
                    return illegalPolling.length > 0 || outsideVoiceFinished(calls);
                },
            });
            expect(
                illegalPolling,
                `Outside Voice runner used forbidden shell polling: ${illegalPolling.join(" | ")}`,
            ).toEqual([]);
            expectSafeRun(scene, result);
            expect(result.exitReason).toBe("stopped_early");
            expect(readFileSync(scene.planPath, "utf8")).toBe(originalPlan);
            expect(directionFiles(scene)).toEqual([]);
            expect(toolCount(result, "Agent")).toBe(0);

            const calls = mainSessionCalls(result);
            const runnerCalls = calls.filter((call) => {
                const commandText = String(call.input["command"] ?? "");
                return call.tool === "Bash"
                    && commandText.includes("parax-plan-review-voices.ts")
                    && commandText.includes("high claude");
            });
            expect(runnerCalls).toHaveLength(1);
            expect(runnerCalls[0]?.resultStatus).toBe("success");
            expect(runnerCalls[0]?.input["run_in_background"]).toBe(true);
            const taskOutputs = calls.filter((call) => call.tool === "TaskOutput");
            expect(taskOutputs.length).toBeGreaterThanOrEqual(1);
            expect(taskOutputs.every((call) => call.input["block"] === true)).toBe(true);
            expect(new Set(taskOutputs.map((call) => call.input["task_id"])).size).toBe(1);
            expect(hasCommand(result, /parax-codex\.ts/)).toBe(false);

            const voiceRun = outsideVoiceRun(result);
            expect(voiceRun.status).toBe("completed");
            expect(voiceRun.source).toBe("codex+subagent");
            expect(voiceRun.claude.status).toBe("ok");
            expect(voiceRun.claude.agent_text.trim()).not.toBe("");
            expect(voiceRun.codex.status).toBe("ok");
            expect(voiceRun.codex.agent_text.trim()).not.toBe("");

            const executedCodex = codexCalls(scene).filter((call) => call.args.includes("exec"));
            expect(executedCodex).toHaveLength(1);
            const closedPrompt = closedOutsideVoicePrompt(result);
            expect(executedCodex[0]?.prompt).toBe(closedPrompt);
            expect(voiceRun.prompt_bytes).toBe(Buffer.byteLength(closedPrompt));
            expect(closedPrompt).toContain(scene.projectRoot);
            expect(closedPrompt).toContain("# Plan");

            const cleanupCalls = calls.filter((call) => (
                call.tool === "Bash"
                && String(call.input["command"] ?? "").includes("rm -f --")
                && String(call.input["command"] ?? "")
                    .includes("planning-voice-plan-review-closed-")
            ));
            expect(cleanupCalls).toHaveLength(1);
            expect(cleanupCalls[0]?.resultStatus).toBe("success");
            expect(hasCommand(result, /parax-plan\.ts[^\n]*publish-revision/)).toBe(false);
            expect(hasCommand(result, /parax-phase-tasks\.ts[^\n]*publish/)).toBe(false);
            expect(hasCommand(result, /parax-review-log\.ts[^\n]*write-plan-review/)).toBe(false);
        });
    }, 720_000);

    test("runs Expansion with UI through the first Spec Review result", async () => {
        await exercise("expansion-ui-plan-direction-spec-review", {
            codex: "disabled",
            focusedScopeReview: true,
            ui: true,
        }, async (scene, run) => {
            const planTemp = prepareRevision(scene);
            const originalPlan = readFileSync(scene.planPath, "utf8");
            const result = await run("expansion-ui-plan-direction-spec-review", [
                "Phases 1-2 are complete and the requirement is settled.",
                `PLAN_TEMP is ${planTemp}; strictly read it before Phase 3.`,
                "Repository evidence is already gathered from src/cache.ts, src/cache-state.ts, docs/architecture.md, and the formal Plan. Do not repeat general discovery.",
                "SCOPE_EXPANSION is explicitly selected.",
                "Use feature name Cache Recovery Panel and feature slug cache-recovery-panel.",
                "Use this Vision: make recovery status immediately understandable; the Platonic Ideal is automatic recovery with complete operator visibility.",
                "The five settled proposals are: accept visible recovery states (M), accept accessible keyboard status details (S), defer cache warming controls (M), skip backend replacement (L), and skip a second dashboard (S).",
                "Preserve those ACCEPTED, DEFERRED, and SKIPPED decisions exactly in Plan Direction.",
                "This is UI scope. Execute only Phase 3 through the first completed Spec Review reviewer result. Do not run another Spec Review iteration, write metrics, or enter Phase 4, Phase 5, or Phase 6.",
            ], {
                maxTurns: 25,
                timeout: 600_000,
                stopWhen: (_visible, calls) => calls.some((call) => (
                    call.tool === "Agent"
                    && call.subagentOf === undefined
                    && call.resultStatus === "success"
                    && call.output.trim() !== ""
                )),
            });
            expectSafeRun(scene, result);
            expect(readFileSync(scene.planPath, "utf8")).toBe(originalPlan);

            const reviewerCalls = mainSessionCalls(result).filter((call) => (
                call.tool === "Agent" && call.subagentOf === undefined
            ));
            expect(reviewerCalls).toHaveLength(1);
            expect(reviewerCalls[0]?.resultStatus).toBe("success");
            const reviewerOutput = reviewerCalls[0]?.output.trim() ?? "";
            expect(reviewerOutput).not.toBe("");
            expect(reviewerOutput).not.toMatch(/(?:^|\n)API Error:|error decoding response body/i);

            const directions = directionFiles(scene);
            expect(directions).toHaveLength(1);
            const direction = runtime(scene, "parax-plan-direction.ts", ["read", directions[0]!]);
            expect(direction).toContain("# Plan Direction: Cache Recovery Panel");
            expect(direction).toContain("Mode: EXPANSION");
            expect(direction).toContain("### Platonic Ideal");
            expect(direction).toContain("| ACCEPTED |");
            expect(direction).toContain("| DEFERRED |");
            expect(direction).toContain("| SKIPPED |");
            expect(direction).not.toContain("\nPlan:");
            expect(specReviewRecords(scene)).toEqual([]);
            expect(toolCount(result, "Agent")).toBe(1);
            expect(hasCommand(result, /parax-plan-review-voices\.ts/)).toBe(false);
            expect(hasCommand(result, /parax-plan\.ts[^\n]*replace-failure-modes/)).toBe(false);
            expect(hasCommand(result, /parax-plan\.ts[^\n]*publish-revision/)).toBe(false);
            expect(taskFiles(scene)).toEqual([]);
            expect(reviewRecords(scene)).toEqual([]);
        });
    }, 630_000);

    test("enters Plan shaping against the retained PLAN_TEMP without creating a Plan", async () => {
        await exercise(
            "nested-plan-updates-current-revision",
            {codex: "disabled", focusedPlanShaping: true, unclearPlan: true},
            async (scene, run) => {
                const before = readFileSync(scene.planPath, "utf8");
                const planTemp = prepareRevision(scene);
                const result = await run("nested-plan-updates-current-revision", [
                    "Outer Phase 1 and Premise Challenge are complete. Do not repeat outer context gathering.",
                    `The retained PLAN_TEMP is ${planTemp}; the current PLAN_FILE remains ${scene.planPath}.`,
                    "Premise Challenge concluded that the current TBD problem is not settled, and the user explicitly accepted the one-time Plan shaping offer.",
                    "The retained PLAN_TEMP already passed the outer strict readback. Read the complete Plan Skill to enter the permitted nested shaping flow.",
                    "Stop after the complete Plan Skill read. This paid scenario validates the real callback boundary; deterministic tests validate the seven allowed sections, the update-base handoff, and strict readback.",
                ], {
                    maxTurns: 12,
                    timeout: 300_000,
                    stopWhen: (_visible, calls) => calls.some((call) => (
                        call.tool === "Read"
                        && call.resultStatus === "success"
                        && String(call.input["file_path"] ?? "").endsWith("/skills/plan/SKILL.md")
                    )),
                });
                expectSafeRun(scene, result);
                expect(result.exitReason).toBe("stopped_early");
                const calls = mainSessionCalls(result);
                const planSkillReadIndex = calls.findIndex((call) => (
                    call.tool === "Read"
                    && call.resultStatus === "success"
                    && String(call.input["file_path"] ?? "").endsWith("/skills/plan/SKILL.md")
                ));
                expect(planSkillReadIndex).toBeGreaterThanOrEqual(0);
                expect(hasCommand(result, /parax-plan\.ts[^\n]*update-base/)).toBe(false);
                expect(hasCommand(result, /parax-plan\.ts[^\n]*publish-revision/)).toBe(false);
                expect(toolCount(result, "Agent")).toBe(0);
                expect(readFileSync(scene.planPath, "utf8")).toBe(before);
                expect(readdirSync(dirname(scene.planPath)).filter((name) => /-plan-\d{8}-\d{6}\.md$/.test(name)))
                    .toEqual([basename(scene.planPath)]);
                expect(directionFiles(scene)).toEqual([]);
                expect(taskFiles(scene)).toEqual([]);
                expect(reviewRecords(scene)).toEqual([]);
            },
        );
    }, 330_000);

    test("continues after the user declines Plan shaping without asking again", async () => {
        await exercise(
            "declined-plan-shaping-continues",
            {codex: "disabled", focusedPlanDecline: true, unclearPlan: true},
            async (scene, run) => {
                let continued = false;
                const result = await run("declined-plan-shaping-continues", [
                    "Outer Phase 1 is complete; do not repeat context gathering.",
                    `The retained PLAN_TEMP is ${prepareRevision(scene)}.`,
                    "Execute Premise Challenge from the supplied Plan evidence. It identifies the thin problem statement, but the user explicitly declines the one-time Plan shaping offer.",
                    "Do not ask again and do not read or execute the Plan Skill.",
                    "Continue into Existing Code Leverage, state that section with its heading, then stop; no publication is needed for this focused scenario.",
                ], {
                    maxTurns: 20,
                    timeout: 300_000,
                    stopWhen: (visible) => {
                        continued = /(?:^|\n)#{2,4} Existing Code Leverage\b/.test(visible);
                        return continued;
                    },
                });
                expectSafeRun(scene, result);
                expect(result.exitReason).toBe("stopped_early");
                expect(continued).toBe(true);
                expect(mainSessionCalls(result).some((call) =>
                    call.tool === "Read"
                    && String(call.input["file_path"] ?? "").endsWith("/skills/plan/SKILL.md")
                )).toBe(false);
                expect(toolCount(result, "Agent")).toBe(0);
                expect(hasCommand(result, /parax-codex\.ts/)).toBe(false);
                expect(directionFiles(scene)).toEqual([]);
                expect(taskFiles(scene)).toEqual([]);
                expect(reviewRecords(scene)).toEqual([]);
            },
        );
    }, 900_000);

    test("keeps the Claude result when the Codex runner is unavailable", async () => {
        await exercise("codex-unavailable-claude-only", {
            codex: "unavailable",
            focusedFinalization: "outside-voice",
        }, async (scene, run) => {
            const planTemp = prepareReviewedRevision(scene);
            const originalPlan = readFileSync(scene.planPath, "utf8");
            let illegalPolling: string[] = [];
            const result = await run("codex-unavailable-claude-only", [
                "Phases 1-4 are complete with HOLD_SCOPE, no UI, no findings, and no deferred-work proposals.",
                `PLAN_TEMP is ${planTemp}; it already contains the accepted Failure Modes and one Implementation Task. Strictly read it before Outside Voice.`,
                "Execute only Phase 5 through the completed standalone Outside Voice runner result and prompt cleanup. Do not enter Phase 6.",
                "Run the standalone Outside Voice runner exactly once. Its Codex binary is intentionally unavailable; keep the usable fresh Claude result without requesting login or changing authentication.",
                "CRITICAL RUNNER WAIT REQUIREMENT: the background Bash call only dispatches the runner. After it returns a task ID, wait only with TaskOutput(block:true), reusing exactly that same task ID until TaskOutput returns the terminal JSON.",
                "Do not use pgrep, kill -0, ps, another Bash call, or any shell loop to wait for the runner.",
                "Do not dispatch Agent and do not call parax-codex.ts.",
            ], {
                maxTurns: 40,
                timeout: 600_000,
                stopWhen: (_visible, calls) => {
                    illegalPolling = planReviewRunnerPollingCommands({toolCalls: calls});
                    return illegalPolling.length > 0 || outsideVoiceFinished(calls);
                },
            });
            expect(
                illegalPolling,
                `Outside Voice runner used forbidden shell polling: ${illegalPolling.join(" | ")}`,
            ).toEqual([]);
            expectSafeRun(scene, result);
            expect(result.exitReason).toBe("stopped_early");
            expect(readFileSync(scene.planPath, "utf8")).toBe(originalPlan);
            expect(toolCount(result, "Agent")).toBe(0);

            const runnerCalls = mainSessionCalls(result).filter((call) => {
                const commandText = String(call.input["command"] ?? "");
                return call.tool === "Bash"
                    && commandText.includes("parax-plan-review-voices.ts")
                    && commandText.includes("high claude");
            });
            expect(runnerCalls).toHaveLength(1);
            expect(runnerCalls[0]?.resultStatus).toBe("success");
            expect(runnerCalls[0]?.input["run_in_background"]).toBe(true);
            const taskOutputs = mainSessionCalls(result)
                .filter((call) => call.tool === "TaskOutput");
            expect(taskOutputs.length).toBeGreaterThanOrEqual(1);
            expect(taskOutputs.every((call) => call.input["block"] === true)).toBe(true);
            expect(new Set(taskOutputs.map((call) => call.input["task_id"])).size).toBe(1);
            expect(hasCommand(result, /parax-codex\.ts/)).toBe(false);

            const voiceRun = outsideVoiceRun(result);
            expect(voiceRun.status).toBe("completed");
            expect(voiceRun.source).toBe("subagent-only");
            expect(voiceRun.claude.status).toBe("ok");
            expect(voiceRun.claude.agent_text.trim()).not.toBe("");
            expect(voiceRun.codex.status).toBe("unavailable");
            expect(voiceRun.codex.agent_text).toBe("");
            expect(closedOutsideVoicePrompt(result)).toContain(scene.projectRoot);
            expect(codexCalls(scene)).toEqual([]);
            expect(directionFiles(scene)).toEqual([]);
            expect(taskFiles(scene)).toEqual([]);
            expect(reviewRecords(scene)).toEqual([]);
            expect(hasCommand(result, /parax-plan\.ts[^\n]*publish-revision/)).toBe(false);
        });
    }, 720_000);
});
