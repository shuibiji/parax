/**
 * @fileoverview 验证全部 Skill 模板在各宿主上的渲染合同
 */
import {describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {SKILL_PREAMBLE_TIERS, renderTemplate} from "../scripts/gen-skill-docs.ts";
import {applyPathRewrites} from "../scripts/host-docs.ts";
import {LEGACY_AGENT_LEVEL} from "./helpers/test-contract-patterns.ts";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");
// 全部 Skill 主模板和分段模板
const templates = [...new Bun.Glob("skills/**/*.md.tmpl").scanSync({cwd: ROOT})].sort();

/**
 * 读取模板正文
 * @param rel 仓库相对路径
 * @returns 模板正文
 */
const source = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");

/**
 * 从模板路径提取 Skill 名称
 * @param rel 模板相对路径
 * @returns Skill 名称
 */
const skillOf = (rel: string): string => rel.split("/")[1]!;

/**
 * 按正式构建规则读取模板所属 Skill 的前言层级
 * @param rel 模板相对路径
 * @returns 分段模板取所属主模板层级，主模板由 renderTemplate 自行读取
 */
function tierOf(rel: string): number | null | undefined {
    if (!rel.includes("/sections/")) {
        return undefined;
    }
    const skill = skillOf(rel) as keyof typeof SKILL_PREAMBLE_TIERS;
    return SKILL_PREAMBLE_TIERS[skill];
}

describe("template and host render matrix", () => {
    test("the matrix contains main and section templates", () => {
        expect(templates.some((rel) => rel.endsWith("/SKILL.md.tmpl"))).toBe(true);
        expect(templates.some((rel) => rel.includes("/sections/"))).toBe(true);
    });

    test("both real adversarial sections dispatch the challenge on every host", () => {
        const sections = templates.filter((rel) => source(rel).includes("{{REVIEW_ADVERSARIAL_STEP}}"));
        expect(sections.map(skillOf)).toEqual(["review", "ship"]);
        for (const rel of sections) {
            for (const host of ["claude", "codex", "agy"]) {
                const rendered = renderTemplate(source(rel), skillOf(rel), getHostConfig(host), tierOf(rel));
                expect(rendered).toContain(`--host ${host} run challenge --agent "$REVIEW_AGENT"`);
            }
        }
    });

    test.each(["claude", "codex", "agy"])("%s keeps the preflight target and only sends explicit effort in every mode", (host) => {
        const agent = host === "codex" ? "agy" : "codex";
        const dir = mkdtempSync(join(tmpdir(), "explicit-review-"));
        try {
            const env = {PATH: process.env.PATH, PARAX_ROOT: dir, REVIEW_AGENT: agent, CODEX_SCOPE: "base", CODEX_REF: "origin/main",
                SESSION_ID: "saved", PROMPT_FILE: join(dir, "prompt"), RESULT_FILE: join(dir, "result")};
            writeFileSync(env.PROMPT_FILE, "Review this change");
            for (const effort of ["", "xhigh"]) {
                const extra = effort ? [effort] : [];
                const calls = [
                    ["review", 0, ["review", "--agent", agent, ...extra, "--base", "origin/main"]],
                    ["review", 1, ["review", "--agent", agent, ...extra]],
                    ["challenge", 0, ["run", "challenge", "--agent", agent, ...extra]],
                    ["consult", 0, ["consult", "--agent", agent, ...extra]],
                    ["consult", 1, ["consult", "--agent", agent, "--resume", "saved", ...extra]],
                ] as const;
                for (const [mode, index, args] of calls) {
                    const text = renderTemplate(source(`skills/codex/sections/${mode}-mode.md.tmpl`), "codex", getHostConfig(host), 2);
                    const commands = [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map(match => match[1]!).filter(body => body.includes("PARAX_CODEX_EXPLICIT=1"));
                    expect(commands[index]).toBeDefined();
                    const result = Bun.spawnSync(["bash", "-c", `bun() { printf '%s\\n' "$@"; }\n${commands[index]}`], {env: {...env, CODEX_EFFORT: effort}});
                    expect(result.exitCode, result.stderr.toString()).toBe(0);
                    expect(readFileSync(env.RESULT_FILE, "utf8").split("\n")).toEqual([`${dir}/bin/parax-agent.ts`, "--host", host, ...args, ""]);
                    if (mode === "consult" && index === 1) {
                        expect(text).toContain(`--host ${host} reset-session --agent "$REVIEW_AGENT"`);
                    }
                }
            }
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    });

    for (const hostName of ["claude", "codex", "agy"] as const) {
        test(`${hostName} keeps the audit in the quote and applies gates only on parent success`, () => {
            const rel = "skills/ship/sections/plan-completion.md.tmpl";
            const section = renderTemplate(source(rel), "ship", getHostConfig(hostName), tierOf(rel));
            const prompt = section.split("**Subagent prompt:**")[1]!.split("**Parent processing:**")[0]!;
            const quote = prompt.match(/^> You are[\s\S]*?^> a count object:.*$/m)![0];
            expect(quote).toContain("> ### Output");
            expect(quote.split("\n").every(line => line.startsWith(">"))).toBe(true);
            expect(quote).toContain("`<comparison-ref>`");
            const review = renderTemplate("{{REVIEW_COMPLETION_AUDIT}}", "review", getHostConfig(hostName));
            for (const audit of [quote, review]) {
                expect(audit).toContain('`git diff "$DIFF_BASE" -p`');
                expect(audit).toContain('`git log "$DIFF_BASE"..HEAD --oneline`');
                expect(audit).not.toContain("DIFF_BASE=$(");
            }
            expect(prompt).not.toMatch(/Gate Logic|parax-todos\.ts|AskUserQuestion/);
            const start = section.indexOf("**On success, including inline success:**");
            const failure = section.indexOf("**If the inline fallback ALSO fails**");
            const end = section.indexOf("\n---", failure);
            expect(start).toBeGreaterThanOrEqual(0);
            expect(failure).toBeGreaterThan(start);
            expect(end).toBeGreaterThan(failure);
            expect(section.slice(failure, end)).not.toMatch(/Gate Logic|parax-todos\.ts/);
            const success = section.slice(start, failure);
            expect(success).toContain("### Gate Logic");
            expect(success).toContain("parax-todos.ts");
        });

        test(`${hostName} renders every template without unresolved placeholders`, () => {
            for (const rel of templates) {
                const rendered = renderTemplate(source(rel), skillOf(rel), getHostConfig(hostName), tierOf(rel));
                expect(rendered).not.toMatch(LEGACY_AGENT_LEVEL);
                expect(rendered, `${hostName}:${rel} rendered an empty product`).not.toBe("");
                expect(rendered, `${hostName}:${rel} retained a placeholder`)
                    .not.toMatch(/\{\{[A-Z_]+(?::[\w-]+)?\}\}/);
            }
        });
    }
});

describe("external-host rendering removes Claude runtime variables", () => {
    test("Codex path rewriting replaces every PARAX_ROOT placeholder", () => {
        const codex = getHostConfig("codex");
        let rewritten = 0;
        for (const rel of templates) {
            const rendered = renderTemplate(source(rel), skillOf(rel), codex, tierOf(rel));
            const final = applyPathRewrites(rendered, codex);
            expect(final, `${rel} retained a PARAX_ROOT placeholder`).not.toContain("${PARAX_ROOT}");
            if (rendered.includes("${PARAX_ROOT}")) {
                rewritten += 1;
                expect(final, rel).toContain("${PARAX_ROOT:-$HOME/.parax/runtimes/codex}");
            }
        }
        expect(rewritten).toBeGreaterThan(0);
    });
});
