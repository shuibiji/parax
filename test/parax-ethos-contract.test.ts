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
    "# ParaX",
    "## AI Looks Powerful. It Is Still a Dumbass.",
    "## Establish What Already Exists",
    "## Falsify First, Then Build the Whole Thing",
    "## The User Decides What to Build",
    "## Choose the Simplest Solution That Fits",
    "## Fully Implement the Solution That Survives",
    "## No Evidence, No Completion",
    "## How These Principles Work Together",
] as const;
const EXPECTED_ZH_HEADINGS = [
    "# ParaX",
    "## AI 看似强大，但其实就是个傻逼",
    "## 先弄清楚已经有什么",
    "## 先找反例，再完整实现",
    "## 做什么由用户决定",
    "## 选择足够简单的方案",
    "## 把最终选定的方案完整做好",
    "## 没有实际结果，就不能说已经完成",
    "## 这些原则怎样一起工作",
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
        expect(content).toContain("AI looks powerful, but it is still a dumbass");
        expect(content).toContain("That appearance is not thought");
        expect(content).toContain("newness is not proof of creation or innovation");
        expect(content).toContain("An astonishing result can be a lucky hit");
        expect(content).toContain("Find the answer in reality. Try to prove it wrong.");
        expect(content).toContain("Fully implement what survives.");
        expect(content).toContain("### Example: A New Result Is Not the Same as Innovation");
        expect(content).toContain("### What This Means for ParaX");
        expect(content).toContain("### AI Does Not Speak Like a Human");
        expect(content).toContain("Before responding, AI must understand what the user actually means");
        expect(content).toContain("Do not translate sentence by sentence");
        expect(content).toContain("AI must not talk nonsense");
        expect(content).toContain("rewrite the complete thought");
        expect(content).toContain("Then prove through real execution that it is done.");
    });

    test("ships a complete natural Chinese edition", () => {
        expect(existsSync(PARAX_ZH_DOCUMENT)).toBe(true);
        const content = readFileSync(PARAX_ZH_DOCUMENT, "utf8");
        expect(headings(content)).toEqual([...EXPECTED_ZH_HEADINGS]);
        expect(content).toContain("AI 看似强大，但其实就是个傻逼");
        expect(content).toContain("但这种样子不是真正的思考");
        expect(content).toContain("### 例子：以前没有出现过，不等于真正创新");
        expect(content).toContain("### 这对 ParaX 意味着什么");
        expect(content).toContain("### AI 也不会说人话");
        expect(content).toContain("瞎猫碰上死耗子");
        expect(content).toContain("ParaX 不认为 AI 具备真正的创造能力、创新能力和判断力");
        expect(content).toContain("回复之前，AI 必须先弄清楚用户真正的意思");
        expect(content).toContain("不能逐句翻译");
        expect(content).toContain("不能为了显得自然就开始乱说话");
        expect(content).toContain("一看就是 AI 写的");
        expect(content).toContain("实际运行结果才算");
        expect(content).not.toMatch(/夹具|门禁|闭环/);
    });

    test("routes the natural-expression rule into every Skill exactly once", () => {
        const templates = [...new Bun.Glob("skills/*/SKILL.md.tmpl").scanSync({cwd: ROOT})].sort();
        expect(templates).toHaveLength(27);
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
            "learn",
            "default",
            "claude",
            "claude",
        ).replace(/\s+/g, " ");
        const tier2 = genPreamble(2, "${PARAX_ROOT}", "${PARAX_ROOT}/bin/", "review", "default", "claude", "claude");
        expect(preamble).toContain("## AI Knows a Lot. It Is Still a Dumbass.");
        expect(preamble).toContain("## Make AI Speak Like a Human");
        expect(preamble).toContain("AI looks powerful, but it is still a dumbass");
        expect(preamble).toContain("that appearance is an algorithmic simulation");
        expect(preamble).toContain("novelty does not prove invention, understanding, or judgment");
        expect(preamble).toContain("An impressive result may be a lucky recombination");
        expect(preamble).toContain("ParaX starts with the current code and with approaches that already exist in the real");
        expect(preamble).toContain("search for evidence that could prove the proposed approach wrong");
        expect(preamble).toContain("Explore only when the user explicitly authorizes experimentation");
        expect(preamble).toContain("This rule governs the words AI writes itself and any paraphrase it is allowed to make, in every output");
        expect(preamble).toContain("No task, language, format, or channel is exempt");
        expect(preamble).toContain("Understand what the user actually means before choosing words");
        expect(preamble).toContain("Never translate sentence by sentence");
        expect(preamble).toContain("Do not talk nonsense");
        expect(preamble).toContain("Do not invent facts, change the user's position");
        expect(preamble).toContain("rewrite the complete thought instead of patching individual words");
        expect(preamble).toContain("Fully implement only a solution that has a verified basis");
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
