/**
 * @fileoverview 验证三种宿主的 browse 元数据、一级前言、命令表和无会话查询
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {BROWSER_COMMANDS, parseBrowserArgv} from "../bin/parax-browser.ts";
import {browserPaths} from "../lib/browser/browser-state.ts";
import {agySkillText, codexSkillPath} from "./helpers/generated-host-products.ts";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE = readFileSync(join(ROOT, "skills/browse/SKILL.md.tmpl"), "utf8");
const CODEX_PATH = codexSkillPath("browse");
const PRODUCTS = {
    claude: readFileSync(join(ROOT, "skills/browse/SKILL.md"), "utf8"),
    codex: readFileSync(CODEX_PATH, "utf8"),
    agy: agySkillText("browse"),
};
const HOSTS = Object.keys(PRODUCTS) as (keyof typeof PRODUCTS)[];
const SHORT = "Use for quick page checks, screenshots, and browser logs.";
const DESCRIPTION = `${SHORT}\n\nQA covers formal tests. Design Review covers visual audits.\n`;

/**
 * 读取文档开头的 YAML 字段，保留多行标量的尾换行
 * @param product 模板或宿主产物
 */
function metadata(product: string): Record<string, unknown> {
    return Bun.YAML.parse(/^---\n([\s\S]*?\n)---\n/.exec(product)![1]!) as Record<string, unknown>;
}

/**
 * 提取技能正文中的 Bash 命令段
 * @param section 需要执行或检查的正文
 */
function bashBlocks(section: string): string[] {
    return [...section.matchAll(/^```bash\n([\s\S]*?)\n```$/gm)].map((match) => match[1]!);
}

describe("browse skill contract", () => {
    test("the template and Claude product retain their routing metadata", () => {
        const template = metadata(TEMPLATE);
        expect(template).toMatchObject({name: "browse", description: DESCRIPTION, "preamble-tier": 1});
        const guidance = String(template.when_to_use).trimEnd();
        expect(metadata(PRODUCTS.claude)).toEqual({
            name: "browse", description: DESCRIPTION, "allowed-tools": ["Bash", "Read", "AskUserQuestion"],
            when_to_use: `${guidance.replaceAll("/parax-", "/parax:")}\n`, metadata: {version: "1.0.0"},
        });
        expect(PRODUCTS.claude).toContain("\n# /parax:browse\n");
    });

    test("the Codex product exposes only public fields and the first paragraph as its short description", () => {
        expect(metadata(PRODUCTS.codex)).toEqual({name: "parax-browse", description: DESCRIPTION});
        expect(PRODUCTS.codex).toContain("\n# $parax-browse\n");
        const yaml = readFileSync(join(dirname(CODEX_PATH), "agents/openai.yaml"), "utf8");
        expect(Bun.YAML.parse(yaml)).toMatchObject({interface: {
            display_name: "ParaX Browse", short_description: SHORT, default_prompt: "Use $parax-browse for this task.",
        }});
    });

    test("the AGY product exposes the public metadata and slash command", () => {
        expect(metadata(PRODUCTS.agy)).toEqual({name: "parax-browse", description: DESCRIPTION});
        expect(PRODUCTS.agy).toContain("\n# /parax-browse\n");
    });

    test("all products present exactly the tier one preamble in order", () => {
        const models = {claude: "claude", codex: "gpt", agy: "gemini"};
        for (const host of HOSTS) {
            const product = PRODUCTS[host];
            const preamble = product.split(/^# (?:\/parax[:-]browse|\$parax-browse)$/m)[0]!.replace(/^```[^\n]*\n[\s\S]*?^```$/gm, "");
            expect([...preamble.matchAll(/^## (.+)$/gm)].map((match) => match[1])).toEqual([
                "Preamble (run first)", "Plan Mode Safe Operations", "Skill Invocation During Plan Mode", "Upgrade check",
                "Routing Setup", `Model-Specific Behavioral Patch (${models[host]})`,
                "Voice", "Completion Status Protocol",
            ]);
            expect(product).not.toMatch(/^## (?:AskUserQuestion Format|Context Recovery|Context Health|Prior Decisions)/m);
            expect(product).not.toContain("parax-decision:route:direct");
        }
    });

    test("the command reference matches the CLI and every browser example parses", () => {
        for (const product of Object.values(PRODUCTS)) {
            const table = product.split("\n## Command reference\n")[1]!.split("\n").filter((line) => line.startsWith("|"));
            const commands = [...table.join("\n").matchAll(/`([^`]+)`/g)]
                .map((match) => match[1]!.split(" ")[0]!).filter((name) => name !== "--area");
            expect(new Set(commands)).toEqual(new Set<string>(BROWSER_COMMANDS));
            const lines = bashBlocks(product.split("### Browser capability gate")[1]!).flatMap((block) => block.split("\n"));
            const examples = lines.filter((line) => line.includes("parax-browser.ts")).map((line) => line.split('parax-browser.ts" ')[1]);
            expect(examples).toEqual(["status", "status", 'goto "$URL"', "snapshot"]);
            for (const example of examples) {
                const argv = example!.replace('"$URL"', "https://example.test").split(" ");
                expect(parseBrowserArgv(argv, {})).toMatchObject({ok: true, command: argv[0]});
            }
        }
    });

    test("browse runs its generated status command without opening a page", () => {
        const roots = {
            claude: "${PARAX_ROOT}",
            codex: "${PARAX_ROOT:-$HOME/.parax/runtimes/codex}",
            agy: "${PARAX_ROOT:-$HOME/.parax/runtimes/agy}",
        };
        for (const host of HOSTS) {
            const product = PRODUCTS[host];
            const first = bashBlocks(product.split("### Browser capability gate")[1]!)[0]!;
            expect(first).toBe(`bun "${roots[host]}/bin/parax-browser.ts" status`);
            const home = mkdtempSync(join(tmpdir(), "parax-browse-status-"));
            try {
                const repo = join(home, "repo");
                mkdirSync(repo);
                const result = spawnSync("bash", ["-c", first], {
                    cwd: repo, encoding: "utf8",
                    env: {HOME: home, TMPDIR: home, PATH: process.env.PATH, PARAX_ROOT: ROOT,
                        CLAUDE_CONFIG_DIR: join(home, "claude"), CODEX_HOME: join(home, "codex"),
                        PARAX_PROJECT_SLUG: "owner-repo", PARAX_BROWSER_REPO_ROOT: repo,
                        PARAX_BROWSER_EXECUTABLE_PATH: join(home, "missing-chromium"),
                        PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: "1", npm_config_offline: "true"},
                });
                expect(result.status, result.stderr).toBe(0);
                expect(JSON.parse(result.stdout)).toEqual({ok: true, slug: "owner-repo", running: false, available: false,
                    reason: "Playwright Chromium is not installed or could not be launched"});
                expect(existsSync(browserPaths(join(home, ".parax"), "owner-repo").daemonFile)).toBe(false);
            } finally {
                rmSync(home, {recursive: true, force: true});
            }
        }
    });
});
