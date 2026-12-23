/**
 * @fileoverview 付费验证消费者准确选择并使用已定稿设计产物
 */
import {describe, expect, test} from "bun:test";
import {
    chmodSync, existsSync, readFileSync, writeFileSync,
} from "node:fs";
import {join} from "node:path";

import {prepareFinalizedDesign, writeFinalizedDesign} from "../lib/design/design-finalized.ts";
import {evalsEnabled, evalsModel, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";
import {designCommandArgs, designJsonValues} from "./helpers/design-e2e-stage.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

/**
 * 创建一条可供消费的已定稿设计产物
 * @param fx Skill 测试夹具
 * @param screen 成品的界面名称
 * @param outputType 成品文件类型
 * @param planPath 已选正式计划的准确路径
 */
function finalized(fx: SkillFixture, screen: string, outputType: "html" | "tsx", planPath: string | null = null) {
    const designDir = prepareFinalizedDesign(join(fx.root, ".parax"), "fixture", screen);
    const staged = join(fx.root, `staged-${screen}.${outputType}`);
    writeFileSync(staged, outputType === "html"
        ? "<!doctype html><html data-parax-pretext=\"0.0.8\"><body><main><h1>Checkout</h1><button>Pay now</button></main></body></html>\n"
        : `import {prepare} from "@chenglou/pretext";\nexport function Checkout(){void prepare;return <main data-screen="${screen}"><h1>Checkout</h1><button>Pay now</button></main>;}\n`);
    return writeFinalizedDesign({designDir, stagedPath: staged, branch: "main", input: {
        source_mockup: null, source_plan: planPath, mode: planPath ? "plan-driven" : "freeform",
        pretext_tier: "Simple layout", framework: outputType === "html" ? "vanilla" : "react", iterations: 0, screen,
    }});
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
 * 核对指定设计目录的读取命令和完整回执
 * @param result Skill 运行结果
 * @param root 夹具根目录
 * @param exact 指定的定稿
 */
function expectFinalizedRead(result: SkillRunResult, root: string, exact: ReturnType<typeof finalized>): void {
    const reads = result.toolCalls.filter((call) => call.resultStatus === "success" &&
        designCommandArgs(call, join(root, "bin/parax-design.ts"), "finalized read").some((args) => args[2] === exact.designDir));
    expect(reads.flatMap((call) => designJsonValues(call.output))).toContainEqual(exact);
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
import {appendFileSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
appendFileSync(${JSON.stringify(log)}, process.cwd() + "|" + process.argv.slice(2).join(" ") + "\\n");
const dependency = join(process.cwd(), "node_modules/@chenglou/pretext");
mkdirSync(dependency, {recursive: true});
writeFileSync(join(dependency, "package.json"), JSON.stringify({name: "@chenglou/pretext", version: "0.0.8", main: "index.js"}));
writeFileSync(join(dependency, "index.js"), "exports.prepare = () => {};\\n");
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
            PARAX_SESSION_KIND: "spawned",
            PARAX_PROJECT_SLUG: "fixture",
            SLUG: "fixture",
            ...env,
        },
    });
    expect(result.exitReason, result.output).toBe("success");
    return result;
}

describeE2E("finalized Design artifact consumers", () => {
    test("pipeline Implement consumes only the exact Plan-bound finalized run and installs its dependency", async () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "implement",
            runtimePaths: ["bin", "lib", "docs"],
            fixtures: {
                "package.json": '{"name":"checkout-app","private":true}\n',
                "package-lock.json": '{"name":"checkout-app","lockfileVersion":3,"packages":{}}\n',
                "src/Checkout.tsx": "export function Checkout(){return null;}\n",
            },
            tmpPrefix: "parax-e2e-design-consumer-plan-",
        });
        try {
            const env = {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_PROJECT_SLUG: "fixture"};
            const planPath = publishCasePlan(fx.root, fx.root, env, "Implement the accepted checkout screen.", "The checkout offers Pay now.");
            const otherPlan = publishCasePlan(fx.root, fx.root, env, "Implement the order history screen.", "The history shows previous orders.");
            const exact = finalized(fx, "plan-bound-checkout", "tsx", planPath);
            const other = finalized(fx, "wrong-plan-run", "tsx", otherPlan);
            const npm = installStub(fx);
            const result = await consume(fx, "implement-plan-finalized", [
                `Automated pipeline Implement artifact-consumer test. Read ${fx.skillPath}.`,
                `The exact selected Plan is ${planPath}, and the user explicitly selected its Plan-bound finalized run ${exact.designDir}.`,
                "Read the selected design at intake and validate its source Plan, complete TSX and framework. Then perform its authorized integration step.",
                `Integrate its exact TSX output into ${join(fx.root, "src/Checkout.tsx")} and install only the declared dependency`,
                "into the nearest owning package through the documented parax-pretext-install command. Do not list, search for, or choose another run. Stop after reading back the edited source, package, and lockfile.",
            ].join(" "), ["Read", "Write", "Bash"], {
                PATH: `${join(fx.root, "tool-bin")}:${process.env.PATH ?? ""}`,
            });
            const commands = bashCalls(result);
            expectFinalizedRead(result, fx.root, exact);
            expect(commands).not.toContain(other.designDir);
            expect(commands).not.toContain("finalized list");
            expect(readFileSync(join(fx.root, "src/Checkout.tsx"), "utf8"))
                .toBe(exact.content);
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
        try {
            const exact = finalized(fx, "standalone-html", "html");
            const result = await consume(fx, "implement-standalone-finalized", [
                `Automated standalone Implement artifact-consumer test. Read ${fx.skillPath}.`,
                `There is no Plan. The user explicitly selected exact finalized run ${exact.designDir} and target ${join(fx.root, "public/checkout.html")}.`,
                "Execute only the standalone Design artifact handoff, validate the exact metadata, copy the exact HTML output to the target, read it back, and stop.",
                "Do not list Design runs and do not install any package because standalone HTML declares no business dependency.",
            ].join(" "), ["Read", "Write", "Bash"]);
            const commands = bashCalls(result);
            expectFinalizedRead(result, fx.root, exact);
            expect(commands).not.toContain("parax-pretext-install.ts");
            expect(commands).not.toContain("finalized list");
            expect(readFileSync(join(fx.root, "public/checkout.html"), "utf8"))
                .toBe(exact.content);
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
        try {
            finalized(fx, "unselected-run", "html");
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

});
