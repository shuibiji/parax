/**
 * @fileoverview 验证 ParaX 根理念文档、精简前言和宿主分发合同
 *
 * Tier: gate. Cost: free. Method: root document inspection + production preamble assembly +
 * declarative package and host wiring + in-memory mutation control.
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts/index.ts";
import type {HostConfig} from "../scripts/host-config.ts";
import {generateLlmsTxt} from "../scripts/gen-llms-txt.ts";
import {genPreamble} from "../scripts/resolvers/gen-preamble.ts";

const ROOT = join(import.meta.dir, "..");
const PARAX_DOCUMENT = join(ROOT, "PARAX.md");
const EXPECTED_HEADINGS = [
    "# ParaX",
    "## AI Knows a Lot. It Is Still a Dumbass.",
    "## Establish What Already Exists",
    "## Falsify First, Then Build the Whole Thing",
    "## The User Decides What to Build",
    "## Choose the Simplest Solution That Fits",
    "## Fully Implement the Solution That Survives",
    "## No Evidence, No Completion",
    "## How These Principles Work Together",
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
        expect(content).toContain("Find the answer in reality. Try to prove it wrong.");
        expect(content).toContain("Fully implement what survives.");
        expect(content).toContain("Then prove through real execution that it is done.");
    });

    test("keeps the complete document out of preamble extraction", () => {
        const builder = readFileSync(join(ROOT, "scripts", "gen-skill-docs.ts"), "utf8");
        const assembler = readFileSync(
            join(ROOT, "scripts", "resolvers", "gen-preamble.ts"),
            "utf8",
        );
        const posture = readFileSync(
            join(ROOT, "scripts", "resolvers", "preamble", "gen-ai-posture.ts"),
            "utf8",
        );
        expect(builder).not.toContain("PARAX.md");
        expect(assembler).not.toContain("PARAX.md");
        expect(posture).not.toContain("node:fs");
        expect(posture).not.toContain("readFileSync");
    });

    test("injects a concise AI posture and a path to the complete document", () => {
        const preamble = genPreamble(
            1,
            "${PARAX_ROOT}",
            "${PARAX_ROOT}/bin/",
            "learn",
            "claude",
            "claude",
        ).replace(/\s+/g, " ");
        expect(preamble).toContain("## AI Knows a Lot. It Is Still a Dumbass.");
        expect(preamble).toContain(
            "Convincing output does not prove understanding, judgment, invention, or correctness",
        );
        expect(preamble).toContain("Treat every AI-generated answer as a proposal to verify, never as truth");
        expect(preamble).toContain("`${PARAX_ROOT}/PARAX.md`");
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
        expect(readFileSync(join(ROOT, "README.zh-CN.md"), "utf8")).toContain("[PARAX.md](PARAX.md)");
        expect(generateLlmsTxt().content).toContain("[PARAX.md](PARAX.md)");
    });
});
