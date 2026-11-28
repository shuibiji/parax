/**
 * @fileoverview 验证 ParaX 根理念文档、精简前言和宿主分发合同
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import type {HostConfig} from "../scripts/host-config.ts";
import {generateLlmsTxt} from "../scripts/gen-llms-txt.ts";
import {genPreamble} from "../scripts/resolvers/gen-preamble.ts";

const ROOT = join(import.meta.dir, "..");
const PARAX_DOCUMENT = join(ROOT, "PARAX.md");
const PARAX_ZH_DOCUMENT = join(ROOT, "PARAX.zh-CN.md");
const EXPECTED_HEADINGS = [
    "# ParaX Engineering Ethos",
    "## Why ParaX",
    "## 1. The Automation Paradox",
    "## 2. The Understanding Paradox",
    "## 3. The Verification Paradox",
    "## 4. The Caution Paradox",
    "## 5. The Expression Paradox",
    "## How These Principles Work Together",
] as const;
const EXPECTED_ZH_HEADINGS = [
    "# ParaX 工程理念",
    "## 为什么叫 ParaX",
    "## 1. 自动化悖论",
    "## 2. 认知悖论",
    "## 3. 验证悖论",
    "## 4. 谨慎悖论",
    "## 5. 表达悖论",
    "## 这些原则如何配合",
] as const;

/**
 * 提取理念文档中的一二级标题
 * @param content Markdown 正文
 * @returns 按原始顺序排列的标题
 */
function headings(content: string): string[] {
    return content.split(/\r?\n/).filter((line) => /^#{1,2} /.test(line));
}

/**
 * 返回理念文档的包和宿主分发缺口
 * @param packageFiles npm 包文件清单
 * @param hosts 待检查宿主
 * @returns 分发缺口列表
 */
function distributionProblems(
    packageFiles: readonly string[],
    hosts: readonly HostConfig[],
): string[] {
    const problems: string[] = [];
    if (!packageFiles.includes("PARAX.md")) {
        problems.push("npm package omits PARAX.md");
    }
    if (!packageFiles.includes("PARAX.zh-CN.md")) {
        problems.push("npm package omits PARAX.zh-CN.md");
    }
    for (const host of hosts) {
        if (!host.runtimeRoot.globalSymlinks.includes("PARAX.md")) {
            problems.push(`${host.name} runtime omits PARAX.md`);
        }
    }
    return problems;
}

/**
 * 读取 npm 包公开文件清单
 * @returns package.json 中的 files 字段
 */
function packageFiles(): string[] {
    const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
        files?: unknown;
    };
    if (!Array.isArray(manifest.files) || !manifest.files.every((item) => typeof item === "string")) {
        throw new Error("package.json files must be a string array");
    }
    return manifest.files;
}

describe("ParaX philosophy contract", () => {
    test("keeps the complete philosophy in one human-readable root document", () => {
        expect(existsSync(PARAX_DOCUMENT)).toBe(true);
        const content = readFileSync(PARAX_DOCUMENT, "utf8");
        expect(headings(content)).toEqual([...EXPECTED_HEADINGS]);
        expect(content).toContain("ParaX takes its name from **Paradox**");
        expect(content).toContain("AI resolves evidence-backed technical questions inside the boundary on its own.");
        expect(content).toContain("zero unbacked defensive guards or fallbacks for imagined extreme cases");
        expect(content).toContain("verify that an approach's preconditions hold in this project and actively look for the cases where it fails");
        expect(content).toContain("agreement across models remains only a signal that must be verified against the actual source code and docs");
        expect(content).toContain("the `Review` ledger records findings and dispositions, and the `QA` receipt preserves real test records");
        expect(content).toContain("Until every required check passes in execution, stay in the current stage");
        expect(content).toContain("When the same approach stalls twice in a row, stop immediately and change tack.");
        expect(content).toContain("Never append disclaimer tails to walk back a conclusion, and never use semantic nitpicking to dodge a direct question.");
        expect(content).toContain("rewrite the whole thought from meaning");
    });

    test("ships a complete natural Chinese edition", () => {
        expect(existsSync(PARAX_ZH_DOCUMENT)).toBe(true);
        const content = readFileSync(PARAX_ZH_DOCUMENT, "utf8");
        expect(headings(content)).toEqual([...EXPECTED_ZH_HEADINGS]);
        expect(content).toContain("ParaX 取名于 **Paradox（悖论）**");
        expect(content).toContain("边界内有明确依据的技术问题由 AI 自行收口");
        expect(content).toContain("拒绝无依据的过度防御与假想极端场景兜底");
        expect(content).toContain("主动查找它在哪些场景下会失效");
        expect(content).toContain("多个模型意见一致仍只是参考信号，最终必须回到源码与文档核实");
        expect(content).toContain("`Review` 账本记录发现的问题与处理决定，`QA` 回执留存真实测试记录");
        expect(content).toContain("必检项未跑通前，留在当前阶段排查修复");
        expect(content).toContain("同一思路连续受阻两次，立即停手切换方法");
        expect(content).toContain("禁止借概念纠偏回避正面问题");
        expect(content).toContain("按完整意思整句重写");
        const closing = "合在一起只有一条闭环：";
        expect(content.trimEnd().split("\n").at(-1)).toStartWith(closing);
        expect(content.replace(closing, "")).not.toMatch(/夹具|门禁|闭环/);
    });

    test("routes the natural-expression rule into every Skill exactly once", () => {
        const templates = [...new Bun.Glob("skills/*/SKILL.md.tmpl").scanSync({cwd: ROOT})].sort();
        expect(templates).toHaveLength(28);
        for (const relative of templates) {
            const template = readFileSync(join(ROOT, relative), "utf8");
            const viaPreamble = template.includes("{{PREAMBLE}}");
            const directly = template.includes("{{MAKE_AI_SPEAK_LIKE_A_HUMAN}}");
            expect(
                Number(viaPreamble) + Number(directly),
                `${relative} must receive the rule through exactly one build path`,
            ).toBe(1);

            const product = readFileSync(join(ROOT, relative.replace(/\.tmpl$/, "")), "utf8");
            const count = product.split("## Make AI Speak Like a Human").length - 1;
            expect(count, `${relative} generated the rule ${count} times`).toBe(1);
        }
    });

    test("keeps the complete document out of preamble extraction", () => {
        const builder = readFileSync(join(ROOT, "scripts", "gen-skill-docs.ts"), "utf8");
        const assembler = readFileSync(
            join(ROOT, "scripts", "resolvers", "gen-preamble.ts"),
            "utf8",
        );
        const capabilityRule = readFileSync(
            join(ROOT, "scripts", "resolvers", "preamble", "gen-ai-is-a-dumbass.ts"),
            "utf8",
        );
        expect(builder).not.toContain("PARAX.md");
        expect(assembler).not.toContain("PARAX.md");
        expect(capabilityRule).not.toContain("node:fs");
        expect(capabilityRule).not.toContain("readFileSync");
    });

    test("injects the AI capability rules and a path to the complete document", () => {
        const preamble = genPreamble(
            1,
            "${PARAX_ROOT}",
            "${PARAX_ROOT}/bin/",
            "claude",
            "claude",
        );
        const tier2 = genPreamble(2, "${PARAX_ROOT}", "${PARAX_ROOT}/bin/", "claude", "claude");
        expect(preamble).toContain("## AI Knows a Lot. It Is Still a Dumbass.");
        expect(preamble).toContain("## Make AI Speak Like a Human");
        expect(tier2).toContain("`${PARAX_ROOT}/PARAX.md`");
        expect(preamble).not.toContain("Ask AI to design an image");
    });

    test("ships the complete document through npm and both host runtimes", () => {
        const hosts = [getHostConfig("claude"), getHostConfig("codex")];
        expect(distributionProblems(packageFiles(), hosts)).toEqual([]);
    });

    test("the distribution guard fails when a host drops the document", () => {
        const claude = getHostConfig("claude");
        const mutated: HostConfig = {
            ...claude,
            runtimeRoot: {
                ...claude.runtimeRoot,
                globalSymlinks: claude.runtimeRoot.globalSymlinks.filter((asset) => asset !== "PARAX.md"),
            },
        };
        expect(mutated.runtimeRoot.globalSymlinks).not.toEqual(claude.runtimeRoot.globalSymlinks);
        expect(distributionProblems(["PARAX.md"], [mutated])).toContain("claude runtime omits PARAX.md");
    });

    test("links the philosophy from public discovery documents", () => {
        expect(readFileSync(join(ROOT, "README.md"), "utf8")).toContain("[PARAX.md](PARAX.md)");
        expect(readFileSync(join(ROOT, "README.zh-CN.md"), "utf8"))
            .toContain("[PARAX 中文版](PARAX.zh-CN.md)");
        expect(readFileSync(PARAX_DOCUMENT, "utf8")).toContain("[简体中文版](PARAX.zh-CN.md)");
        expect(readFileSync(PARAX_ZH_DOCUMENT, "utf8")).toContain("[English](PARAX.md)");
        expect(generateLlmsTxt().content).toContain("[PARAX.md](PARAX.md)");
    });
});
