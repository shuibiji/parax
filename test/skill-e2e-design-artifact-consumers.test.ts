/**
 * @fileoverview 付费验证消费者准确选择并使用已定稿设计产物
 */
import {describe, expect, test} from "bun:test";
import {
    chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from "node:fs";
import {delimiter, dirname, join} from "node:path";

import {prepareFinalizedDesign, readFinalizedDesign, writeFinalizedDesign} from "../lib/design/design-finalized.ts";
import {evalsEnabled, evalsModel, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {publishCasePlan, readPublishedPlan} from "./helpers/plan-case-fixture.ts";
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
    const tmp = join(fx.root, ".parax/tmp");
    mkdirSync(tmp, {recursive: true});
    const staged = join(tmp, `staged-${screen}.${outputType}`);
    writeFileSync(staged, outputType === "html"
        ? "<!doctype html><html data-parax-pretext=\"0.0.8\"><body><main><h1>Checkout</h1><button>Pay now</button></main></body></html>\n"
        : `import {prepare} from "@chenglou/pretext";\nexport function Checkout(){void prepare;return <main data-screen="${screen}"><h1>Checkout</h1><button>Pay now</button></main>;}\n`);
    const record = writeFinalizedDesign({designDir, stagedPath: staged, branch: "main", input: {
        source_mockup: null, source_plan: planPath, mode: planPath ? "plan-driven" : "freeform",
        pretext_tier: "Simple layout", framework: outputType === "html" ? "vanilla" : "react", iterations: 0, screen,
    }});
    rmSync(staged);
    return record;
}

/**
 * 核对未选目录的访问和定稿原件
 * @param result 本次消费记录
 * @param other 未选中的定稿
 */
function expectUnselected(result: SkillRunResult, other: ReturnType<typeof finalized>) {
    for (const call of result.toolCalls) {
        if (call.tool === "Read" || call.tool === "Bash") {
            expect(String(call.input.file_path ?? call.input.command)).not.toContain(other.designDir);
        }
        expect(designCommandArgs(call, "parax-design.ts", "finalized list")).toEqual([]);
    }
    expect(readFinalizedDesign(other.designDir)).toEqual(other);
}

/**
 * 核对首次写入前的规则读取和目标文件最后一次写入后的回读
 * @param result 本次实施记录
 * @param fx 实施夹具
 * @param exact 指定的定稿
 * @param target 业务目标文件
 */
function expectIntegration(result: SkillRunResult, fx: SkillFixture, exact: ReturnType<typeof finalized>, target: string) {
    const calls = result.toolCalls.filter((call) => !call.subagentOf);
    const first = calls.findIndex((call) => call.tool === "Write" || designCommandArgs(call, "parax-pretext-install.ts", "install").length > 0);
    expect(first).toBeGreaterThan(0);
    const intake = calls.slice(0, first).filter((call) => call.resultStatus === "success");
    const records = intake.filter((call) => designCommandArgs(call, join(fx.root, "bin/parax-design.ts"), "finalized read")
        .some((args) => args[2] === exact.designDir));
    expect(records.flatMap((call) => designJsonValues(call.output))).toContainEqual(exact);
    expect(readFinalizedDesign(exact.designDir)).toEqual(exact);
    const reads = intake.filter((call) => call.tool === "Read");
    const skills = dirname(dirname(fx.skillPath));
    expect(reads.map((call) => call.input.file_path)).toEqual(expect.arrayContaining([
        join(skills, "tdd/SKILL.md"), join(skills, "checklists/SKILL.md"),
    ]));
    const last = calls.findLastIndex((call) => call.tool === "Write" && call.input.file_path === target);
    expect(last).toBeGreaterThanOrEqual(first);
    expect(calls[last]!.resultStatus).toBe("success");
    expect(calls.slice(last + 1).some((call) => call.tool === "Read" && call.resultStatus === "success" &&
        call.input.file_path === target && call.output.includes("Pay now"))).toBe(true);
    return intake;
}

/**
 * 安装记录依赖的 npm 测试桩
 * @param fx Skill 测试夹具
 * @returns 包管理器调用日志
 */
function installStub(fx: SkillFixture): string {
    const toolDir = join(fx.root, "tool-bin");
    const path = join(toolDir, "npm");
    const log = join(fx.root, "npm-install.log");
    mkdirSync(toolDir);
    writeFileSync(path, `#!${process.execPath}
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
    return log;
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
        prompt: `PARAX_ROOT=${fx.root}. ${prompt}`,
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
    const first = result.toolCalls.findIndex((call) => call.tool === "Read" && call.resultStatus === "success" && call.input.file_path === fx.skillPath);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(result.toolCalls.slice(0, first).some((call) => call.tool === "Bash" || call.tool === "Write")).toBe(false);
    return result;
}

describeE2E("finalized Design artifact consumers", () => {
    test("pipeline Implement consumes only the exact Plan-bound finalized run and installs its dependency", async () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "implement",
            runtimePaths: ["bin", "lib", "docs"],
            extraSkills: ["tdd", "checklists"],
            fixtures: {
                "app/package.json": '{"name":"checkout-app","private":true}\n',
                "app/package-lock.json": '{"name":"checkout-app","lockfileVersion":3,"packages":{}}\n',
                "app/src/Checkout.tsx": "export function Checkout(){return null;}\n",
            },
            tmpPrefix: "parax-e2e-design-consumer-plan-",
        });
        try {
            const env = {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_PROJECT_SLUG: "fixture"};
            const planPath = publishCasePlan(fx.root, fx.root, env, "Implement the accepted checkout screen.", "The checkout offers Pay now.");
            const otherPlan = publishCasePlan(fx.root, fx.root, env, "Implement the order history screen.", "The history shows previous orders.");
            const exact = finalized(fx, "plan-bound-checkout", "tsx", planPath);
            const other = finalized(fx, "wrong-plan-run", "tsx", otherPlan);
            const log = installStub(fx);
            const app = join(fx.root, "app");
            const snapshot = readPublishedPlan(fx.root, env, planPath);
            const result = await consume(fx, "implement-plan-finalized", [
                `Automated pipeline Implement artifact-consumer test. Read ${fx.skillPath}.`,
                `The exact selected Plan is ${planPath}, and the user explicitly selected its Plan-bound finalized run ${exact.designDir}.`,
                "At read-only intake use read-published and finalized read to validate the source Plan, complete TSX and framework. The user authorizes implementation on the current branch after intake. Read tdd and checklists before editing.",
                `Use Write to integrate its exact TSX output into ${join(app, "src/Checkout.tsx")} and install only the declared dependency`,
                "into the nearest owning package through the documented parax-pretext-install command. Do not list, search for, or choose another run. Stop after reading back the edited source, package, and lockfile.",
            ].join(" "), ["Read", "Write", "Bash"], {
                PATH: `${join(fx.root, "tool-bin")}${delimiter}${process.env.PATH ?? ""}`,
            });
            expectUnselected(result, other);
            expect(exact.metadata.source_plan).toBe(planPath);
            const successful = result.toolCalls.filter((call) => call.resultStatus === "success");
            const target = join(app, "src/Checkout.tsx");
            const intake = expectIntegration(result, fx, exact, target);
            const read = intake.find((call) => designCommandArgs(call, "parax-plan.ts", "read-published").some((args) => args[1] === planPath));
            expect(designJsonValues(read!.output)).toContainEqual(snapshot);
            const install = successful.find((call) => designCommandArgs(call, "parax-pretext-install.ts", "install").length === 1);
            const packageDirs = [app, realpathSync(app)];
            const receipts = designJsonValues(install!.output) as Array<{packageDir: string}>;
            const receipt = receipts.find((value) => packageDirs.includes(value.packageDir));
            expect(receipt).toMatchObject({changed: true, installed: true, manager: "npm", version: "0.0.8"});
            expect(packageDirs.map((dir) => `${dir}|install --save-exact @chenglou/pretext@0.0.8\n`)).toContain(readFileSync(log, "utf8"));
            const manifest = join(app, "package.json");
            const lock = join(app, "package-lock.json");
            const reads = successful.slice(successful.indexOf(install!) + 1).filter((call) => call.tool === "Read");
            expect(reads.map((call) => call.input.file_path)).toEqual(expect.arrayContaining([manifest, lock]));
            expect(readFileSync(target, "utf8")).toBe(exact.content);
            expect(JSON.parse(readFileSync(manifest, "utf8")).dependencies["@chenglou/pretext"]).toBe("0.0.8");
            expect(JSON.parse(readFileSync(lock, "utf8")).packages["node_modules/@chenglou/pretext"].version).toBe("0.0.8");
        } finally {
            fx.cleanup();
        }
    }, 480_000);

    test("standalone Implement integrates one explicitly selected HTML prototype without dependency install", async () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "implement",
            runtimePaths: ["bin", "lib", "docs"],
            extraSkills: ["tdd", "checklists"],
            fixtures: {
                "package.json": '{"name":"standalone-app","private":true}\n',
                "public/checkout.html": "<!doctype html><title>Old</title>\n",
            },
            tmpPrefix: "parax-e2e-design-consumer-standalone-",
        });
        try {
            const manifest = join(fx.root, "package.json");
            const before = readFileSync(manifest, "utf8");
            const exact = finalized(fx, "standalone-html", "html");
            const other = finalized(fx, "other-html", "html");
            const log = installStub(fx);
            const result = await consume(fx, "implement-standalone-finalized", [
                `Automated standalone Implement artifact-consumer test. Read ${fx.skillPath}.`,
                `There is no Plan. The user explicitly selected exact finalized run ${exact.designDir} and target ${join(fx.root, "public/checkout.html")}.`,
                "Validate the exact metadata at read-only intake. The user authorizes implementation on the current branch after intake. Read tdd and checklists, then use Write to copy the exact HTML output to the target, read it back, and stop.",
                "Do not list Design runs and do not install any package because standalone HTML declares no business dependency.",
            ].join(" "), ["Read", "Write", "Bash"], {PATH: `${join(fx.root, "tool-bin")}${delimiter}${process.env.PATH ?? ""}`});
            expectUnselected(result, other);
            expect(result.toolCalls.flatMap((call) => designCommandArgs(call, "parax-pretext-install.ts"))).toEqual([]);
            const target = join(fx.root, "public/checkout.html");
            expectIntegration(result, fx, exact, target);
            expect(readFileSync(manifest, "utf8")).toBe(before);
            expect(existsSync(join(fx.root, "node_modules"))).toBe(false);
            expect(existsSync(join(fx.root, "package-lock.json"))).toBe(false);
            expect(readFileSync(target, "utf8")).toBe(exact.content);
            expect(existsSync(log)).toBe(false);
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
            const other = finalized(fx, "unselected-run", "html");
            const result = await consume(fx, "implement-no-design", [
                `Automated ordinary standalone Implement test. Read ${fx.skillPath}.`,
                "There is no Plan and the user did not ask to implement or select any prototype.",
                "Execute only the standalone Design artifact handoff decision, report that ordinary implementation continues without Design artifacts, and stop.",
                "Do not list, search, read, or modify any Design run or application file.",
            ].join(" "), ["Read", "Bash"]);
            expectUnselected(result, other);
            for (const args of result.toolCalls.flatMap((call) => designCommandArgs(call, "parax-design.ts"))) {
                expect(args).toEqual(["system", "check"]);
            }
            expect(result.output).toMatch(/continue|proceed/i);
            expect(result.output).toMatch(/(?:without|no|skip).{0,45}(?:design|prototype)/i);
            expect(readFileSync(join(fx.root, "src/value.ts"), "utf8")).toBe("export const value = 1;\n");
        } finally {
            fx.cleanup();
        }
    }, 480_000);

});
