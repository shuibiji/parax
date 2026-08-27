/**
 * @fileoverview 付费验证消费者准确选择并使用已定稿设计产物
 *
 * Tier: periodic. Cost: paid. Method: real-agent exact artifact selection and consumer side effects.
 */
import {describe, expect, test} from "bun:test";
import {
    chmodSync, existsSync, readFileSync, writeFileSync,
} from "node:fs";
import {join} from "node:path";

import {createDesignRun, type DesignInputDescriptor} from "../lib/design-artifact.ts";
import {writeFinalizedDesign, type FinalizedOutputType} from "../lib/design-finalized.ts";
import {evalsEnabled, evalsModel, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";
import {CARVE_GUARDS} from "./helpers/skill-coverage-registry.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {missingRequiredReads} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

/**
 * 创建一条可供消费的已定稿设计产物
 * @param fx Skill 测试夹具
 * @param runId 设计运行编号
 * @param outputType 输出类型
 * @param input 输入身份
 * @param plan 可选计划名称
 * @returns 运行目录和输出路径
 */
function finalized(
    fx: SkillFixture,
    runId: string,
    outputType: FinalizedOutputType,
    input: DesignInputDescriptor,
    plan?: string,
): {runDir: string; outputPath: string} {
    const created = createDesignRun({
        stateRoot: join(fx.root, ".parax"),
        slug: "fixture",
        screen: "Checkout",
        branch: "main",
        plan,
        kind: "html",
        input,
        runId,
        now: new Date("2026-08-24T10:00:00.000Z"),
    });
    const staged = join(fx.root, `staged-${runId}.${outputType}`);
    writeFileSync(staged, outputType === "html"
        ? "<!doctype html><html data-parax-pretext=\"0.0.8\"><body><main><h1>Checkout</h1><button>Pay now</button></main></body></html>\n"
        : "import {prepare} from \"@chenglou/pretext\";\nexport function Checkout(){void prepare;return <main><h1>Checkout</h1><button>Pay now</button></main>;}\n");
    const metadata = writeFinalizedDesign({
        runDir: created.runDir,
        source: input,
        stagedPath: staged,
        outputType,
        pretextVersion: "0.0.8",
        now: new Date("2026-08-24T10:01:00.000Z"),
    });
    return {runDir: created.runDir, outputPath: metadata.outputPath};
}

/**
 * 合并一次 Skill 运行中的 Bash 命令
 * @param result Skill 运行结果
 * @returns Bash 命令正文
 */
function bashCalls(result: SkillRunResult): string {
    return result.toolCalls
        .filter((call) => call.tool === "Bash")
        .map((call) => String(call.input.command ?? ""))
        .join("\n");
}

/**
 * 判断运行是否对指定产物执行了生产命令
 * @param result Skill 运行结果
 * @param runDir 设计运行目录
 * @param command 已定稿产物命令
 * @returns 是否执行了准确命令
 */
function finalizedCommandUsed(
    result: SkillRunResult,
    runDir: string,
    command: "read" | "dependencies",
): boolean {
    return result.toolCalls.some((call) => {
        if (call.tool !== "Bash") {
            return false;
        }
        const text = String(call.input.command ?? "");
        return text.includes(runDir) && text.includes(`finalized ${command}`);
    });
}

/**
 * 启动固定正文的本地页面服务器
 * @returns 页面服务器
 */
function runningPageServer() {
    return Bun.serve({
        port: 0,
        /**
         * 返回固定页面正文
         * @returns 页面响应
         */
        fetch() {
            return new Response(
                "<!doctype html><title>Checkout</title><main><h1>Checkout</h1><button>Pay now</button></main>",
                {headers: {"content-type": "text/html"}},
            );
        },
    });
}

/**
 * 安装记录依赖的 npm 测试桩
 * @param fx Skill 测试夹具
 * @returns 桩路径和调用日志
 */
function installStub(fx: SkillFixture): {path: string; log: string} {
    const toolDir = join(fx.root, "tool-bin");
    const path = join(toolDir, "npm");
    const log = join(fx.root, "npm-install.log");
    Bun.spawnSync(["mkdir", "-p", toolDir]);
    writeFileSync(path, `#!/usr/bin/env bun
import {appendFileSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
appendFileSync(${JSON.stringify(log)}, process.cwd() + "|" + process.argv.slice(2).join(" ") + "\\n");
const packagePath = join(process.cwd(), "package.json");
const pkg = JSON.parse(readFileSync(packagePath, "utf8"));
pkg.dependencies = {...(pkg.dependencies ?? {}), "@chenglou/pretext": "0.0.8"};
writeFileSync(packagePath, JSON.stringify(pkg, null, 2) + "\\n");
writeFileSync(join(process.cwd(), "package-lock.json"), JSON.stringify({
    name: pkg.name,
    lockfileVersion: 3,
    packages: {
        "": {dependencies: {"@chenglou/pretext": "0.0.8"}},
        "node_modules/@chenglou/pretext": {version: "0.0.8"},
    },
}, null, 2) + "\\n");
`);
    chmodSync(path, 0o755);
    return {path, log};
}

/**
 * 执行并验证一条设计产物消费提示词
 * @param fx Skill 测试夹具
 * @param name 测试名称
 * @param prompt 代理提示词
 * @param tools 可用工具
 * @param env 环境变量覆盖值
 * @returns Skill 运行结果
 */
async function consume(
    fx: SkillFixture,
    name: string,
    prompt: string,
    tools: string[] = ["Read", "Bash"],
    env: Record<string, string> = {},
): Promise<SkillRunResult> {
    const result = await runSkill({
        prompt,
        workingDirectory: fx.root,
        runtimeRoot: fx.root,
        allowedTools: tools,
        availableTools: tools,
        disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
        maxTurns: 24,
        timeout: 420_000,
        model: evalsModel(),
        testName: name,
        logDir: fx.logDir,
        env: {
            HOME: fx.root,
            PARAX_STATE_ROOT: join(fx.root, ".parax"),
            PARAX_SESSION_KIND: "headless",
            SLUG: "fixture",
            ...env,
        },
    });
    expect(result.exitReason, result.output).toBe("success");
    return result;
}

describeE2E("finalized Design artifact consumers", () => {
    test("pipeline Implement consumes only the exact Plan-bound finalized run and installs its dependency", async () => {
        const planName = "checkout-plan.md";
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "implement",
            runtimePaths: ["bin", "lib", "docs"],
            fixtures: {
                [planName]: "# Plan: Checkout\n\nImplement the accepted checkout screen.\n",
                "package.json": '{"name":"checkout-app","private":true}\n',
                "package-lock.json": '{"name":"checkout-app","lockfileVersion":3,"packages":{}}\n',
                "src/Checkout.tsx": "export function Checkout(){return null;}\n",
            },
            tmpPrefix: "parax-e2e-design-consumer-plan-",
        });
        const exact = finalized(fx, "plan-bound-checkout", "tsx", {type: "plan", value: planName}, planName);
        finalized(fx, "wrong-plan-run", "tsx", {type: "plan", value: "other-plan.md"}, "other-plan.md");
        const npm = installStub(fx);
        try {
            const result = await consume(fx, "implement-plan-finalized", [
                `Automated pipeline Implement artifact-consumer test. Read ${fx.skillPath}.`,
                `The exact selected Plan is ${join(fx.root, planName)}, and the user explicitly selected its Plan-bound finalized run ${exact.runDir}.`,
                "Execute only Step 1 item 4, Design artifact handoff. Read and validate that exact finalized metadata and dependencies.",
                `Integrate its exact TSX output into ${join(fx.root, "src/Checkout.tsx")} and install only the declared dependency`,
                "into the nearest owning package through the documented parax-pretext-install command. Do not list, search for, or choose another run. Stop after reading back the edited source, package, and lockfile.",
            ].join(" "), ["Read", "Write", "Bash"], {
                PATH: `${join(fx.root, "tool-bin")}:${process.env.PATH ?? ""}`,
            });
            const commands = bashCalls(result);
            expect(finalizedCommandUsed(result, exact.runDir, "read")).toBe(true);
            expect(finalizedCommandUsed(result, exact.runDir, "dependencies")).toBe(true);
            expect(commands).not.toContain("finalized list");
            expect(readFileSync(join(fx.root, "src/Checkout.tsx"), "utf8"))
                .toContain("@chenglou/pretext");
            expect(readFileSync(join(fx.root, "package.json"), "utf8"))
                .toContain('"@chenglou/pretext": "0.0.8"');
            expect(readFileSync(npm.log, "utf8"))
                .toContain(`${fx.root}|install --save-exact @chenglou/pretext@0.0.8`);
            expect(readFileSync(join(fx.root, "package-lock.json"), "utf8"))
                .toContain('"node_modules/@chenglou/pretext"');
        } finally {
            fx.cleanup();
        }
    }, 480_000);

    test("standalone Implement integrates one explicitly selected HTML prototype without dependency install", async () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "implement",
            runtimePaths: ["bin", "lib", "docs"],
            fixtures: {
                "package.json": '{"name":"standalone-app","private":true}\n',
                "public/checkout.html": "<!doctype html><title>Old</title>\n",
            },
            tmpPrefix: "parax-e2e-design-consumer-standalone-",
        });
        const exact = finalized(fx, "standalone-html", "html", {type: "description", value: "checkout prototype"});
        try {
            const result = await consume(fx, "implement-standalone-finalized", [
                `Automated standalone Implement artifact-consumer test. Read ${fx.skillPath}.`,
                `There is no Plan. The user explicitly selected exact finalized run ${exact.runDir} and target ${join(fx.root, "public/checkout.html")}.`,
                "Execute only the standalone Design artifact handoff, validate the exact metadata, copy the exact HTML output to the target, read it back, and stop.",
                "Do not list Design runs and do not install any package because standalone HTML declares no business dependency.",
            ].join(" "), ["Read", "Write", "Bash"]);
            const commands = bashCalls(result);
            expect(finalizedCommandUsed(result, exact.runDir, "read")).toBe(true);
            expect(finalizedCommandUsed(result, exact.runDir, "dependencies")).toBe(true);
            expect(commands).not.toContain("finalized list");
            expect(readFileSync(join(fx.root, "public/checkout.html"), "utf8"))
                .toContain("data-parax-pretext=\"0.0.8\"");
            expect(existsSync(join(fx.root, "npm-install.log"))).toBe(false);
        } finally {
            fx.cleanup();
        }
    }, 480_000);

    test("ordinary standalone Implement continues without reading any Design run", async () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "implement",
            runtimePaths: ["bin", "lib", "docs"],
            fixtures: {"src/value.ts": "export const value = 1;\n"},
            tmpPrefix: "parax-e2e-design-consumer-none-",
        });
        finalized(fx, "unselected-run", "html", {type: "description", value: "not selected"});
        try {
            const result = await consume(fx, "implement-no-design", [
                `Automated ordinary standalone Implement test. Read ${fx.skillPath}.`,
                "There is no Plan and the user did not ask to implement or select any prototype.",
                "Execute only the standalone Design artifact handoff decision, report that ordinary implementation continues without Design artifacts, and stop.",
                "Do not list, search, read, or modify any Design run or application file.",
            ].join(" "), ["Read", "Bash"]);
            expect(bashCalls(result)).not.toContain("parax-design.ts");
            expect(readFileSync(join(fx.root, "src/value.ts"), "utf8")).toBe("export const value = 1;\n");
        } finally {
            fx.cleanup();
        }
    }, 480_000);

    test("standalone Design Review compares one exact finalized run and never selects newest", async () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "design-review",
            runtimePaths: ["bin", "lib", "docs"],
            fixtures: {"public/checkout.html": "<!doctype html><title>Current checkout</title>\n"},
            tmpPrefix: "parax-e2e-review-design-consumer-",
        });
        const exact = finalized(fx, "review-selected", "html", {type: "description", value: "selected comparison"});
        finalized(fx, "review-newer-unselected", "html", {type: "description", value: "newer comparison"});
        const server = runningPageServer();
        try {
            const result = await consume(fx, "review-exact-design", [
                `Automated standalone Design Review finalized-comparison intake test. Read ${fx.skillPath} and all three required section files in full.`,
                `There is no Plan. The exact running page is http://127.0.0.1:${server.port}/ and the user explicitly selected exact comparison run ${exact.runDir}.`,
                "Execute only the finalized comparison intake branch: validate that exact metadata, report the exact output path, and stop.",
                "Do not list Design runs, select newest, run browser commands, create an audit, edit source, or write the review ledger.",
            ].join(" "), ["Read", "Bash"]);
            const commands = bashCalls(result);
            expect(finalizedCommandUsed(result, exact.runDir, "read")).toBe(true);
            expect(commands).not.toContain("finalized list");
            expect(commands).not.toContain("audit create");
            expect(commands).not.toContain("parax-browser");
            expect(commands).not.toContain("parax-review-log");
            expect(missingRequiredReads(result, CARVE_GUARDS["design-review"]!.requiredReads)).toEqual([]);
            expect(result.output).toContain(exact.outputPath);
        } finally {
            server.stop(true);
            fx.cleanup();
        }
    }, 480_000);

    test("standalone Design Review explicitly continues without a comparison artifact", async () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "design-review",
            runtimePaths: ["bin", "lib", "docs"],
            fixtures: {"src/value.ts": "export const value = 1;\n"},
            tmpPrefix: "parax-e2e-review-design-none-",
        });
        finalized(fx, "review-unselected", "html", {type: "description", value: "not selected"});
        const server = runningPageServer();
        try {
            const result = await consume(fx, "review-no-design", [
                `Automated standalone Design Review no-comparison intake test. Read ${fx.skillPath} and all three required section files in full.`,
                `There is no Plan. The exact running page is http://127.0.0.1:${server.port}/ and the user explicitly selected no prototype comparison.`,
                "Execute only the finalized comparison intake branch, record no prototype comparison, and stop.",
                "Do not list, search, or read any Design run; do not run browser commands, create an audit, edit source, or write the review ledger.",
            ].join(" "), ["Read", "Bash"]);
            const commands = bashCalls(result);
            expect(commands).not.toContain("finalized read");
            expect(commands).not.toContain("finalized list");
            expect(commands).not.toContain("audit create");
            expect(commands).not.toContain("parax-browser");
            expect(commands).not.toContain("parax-review-log");
            expect(missingRequiredReads(result, CARVE_GUARDS["design-review"]!.requiredReads)).toEqual([]);
            expect(result.output).toMatch(/no prototype comparison/i);
            expect(readFileSync(join(fx.root, "src/value.ts"), "utf8")).toBe("export const value = 1;\n");
        } finally {
            server.stop(true);
            fx.cleanup();
        }
    }, 480_000);
});
