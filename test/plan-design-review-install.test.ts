/**
 * @fileoverview 验证五个设计入口在隔离宿主中的真实安装和发现路径
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {lifecycleEnvironment, type LifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

import {resolveBrowserExecutablePath} from "../lib/browser/browser-chromium.ts";
import {chromium} from "playwright";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
let root = "";
let env: LifecycleEnvironment;
let source = UNINITIALIZED_DIR;
let installed: ReturnType<typeof spawnSync>;

beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "pd-install-"));
    env = lifecycleEnvironment(root, {
        PARAX_BROWSER_EXECUTABLE_PATH: resolveBrowserExecutablePath() ?? chromium.executablePath(),
    });
    source = join(root, "source");
    mkdirSync(source);
    for (const path of ["setup.ts", "package.json", "PARAX.md", "llms.txt", "docs", "assets", "bin", "lib", "hosts", "hooks", "scripts", "skills"]) {
        cpSync(join(ROOT, path), join(source, path), {recursive: true});
    }
    symlinkSync(join(ROOT, "node_modules"), join(source, "node_modules"), process.platform === "win32" ? "junction" : "dir");
    installed = spawnSync(process.execPath, [join(source, "setup.ts"), "--host", "both", "--quiet"], {
        cwd: source, env: {...process.env, ...env}, encoding: "utf8", timeout: 60_000,
    });
    expect(installed.status, `${installed.stdout}\n${installed.stderr}`).toBe(0);
}, 90_000);

afterAll(() => {
    if (root) {
        rmSync(root, {recursive: true, force: true});
    }
});

/**
 * 读取安装后的固定前言字段
 * @param text Skill 正文
 */
function frontmatter(text: string): Record<string, unknown> {
    const block = text.match(/^---\n([\s\S]*?)\n---/m);
    expect(block).not.toBeNull();
    return Bun.YAML.parse(block![1]!) as Record<string, unknown>;
}

describe("plan-design-review installed host products", () => {
    test("Claude installs the complete external section and freezes runtime paths", () => {
        const runtime = join(env.HOME, ".parax", "runtimes", "claude");
        const plugin = join(runtime, "claude-plugin");
        const discovery = join(env.CLAUDE_CONFIG_DIR, "skills", "parax");
        expect(realpathSync(discovery)).toBe(plugin);
        const skill = readFileSync(join(discovery, "skills/plan-design-review/SKILL.md"), "utf8");
        const original = frontmatter(readFileSync(join(source, "skills/plan-design-review/SKILL.md"), "utf8"));
        delete original["preamble-tier"];
        expect(frontmatter(skill)).toEqual(original);
        const pointer = join(runtime, "skills/plan-design-review/sections/review-sections.md");
        expect(skill).toContain(pointer);
        const section = readFileSync(join(discovery, "skills/plan-design-review/sections/review-sections.md"), "utf8");
        expect(readFileSync(pointer, "utf8")).toBe(section);
        expect(section).toContain("### Pass 7: Unresolved Design Decisions");
        expect(section).toContain(`${runtime}/bin/parax-review-log.ts" write-plan-design-review`);
        expect(skill + section).not.toContain("${PARAX_ROOT}");
        expect(skill + section).not.toContain("{{");
    });

    test.each(["plan", "plan-review", "plan-eng-review"])("Claude preserves the shared Section installation for %s", (name) => {
        const runtime = join(env.HOME, ".parax", "runtimes", "claude");
        const canonical = join(runtime, "claude-plugin", "skills", name, "sections");
        const sections = readdirSync(canonical).filter((file) => file.endsWith(".md"));
        expect(sections.length).toBeGreaterThan(0);
        for (const section of sections) {
            const installed = readFileSync(join(canonical, section), "utf8");
            expect(readFileSync(join(runtime, "skills", name, "sections", section), "utf8")).toBe(installed);
            expect(installed).not.toContain("${PARAX_ROOT}");
            expect(installed).not.toContain("{{");
        }
    });

    test("Codex discovers inline review and exact metadata through the same installed link", () => {
        const discovered = join(env.HOME, ".codex/skills/parax-plan-design-review");
        const canonical = join(env.HOME, ".parax/runtimes/codex/codex-skills/parax-plan-design-review");
        expect(realpathSync(discovered)).toBe(canonical);
        const text = readFileSync(join(discovered, "SKILL.md"), "utf8");
        const header = frontmatter(text);
        expect(Object.keys(header)).toEqual(["name", "description"]);
        expect(header["name"]).toBe("parax-plan-design-review");
        expect(text).toContain("### Pass 7: Unresolved Design Decisions");
        expect(text).toContain('parax-agent.ts" --host codex run review --agent "$REVIEW_AGENT"');
        expect(text).toContain('parax-review-log.ts" write-design-outside-voices');
        expect(text).not.toContain("{{");
        expect(text).not.toContain("${PARAX_ROOT}");
        expect(text).toContain('${PARAX_ROOT:-$HOME/.parax/runtimes/codex}/bin/parax-review-log.ts" write-plan-design-review');
        const metadata = Bun.YAML.parse(readFileSync(join(discovered, "agents/openai.yaml"), "utf8"));
        expect(metadata).toEqual({
            interface: {
                display_name: "ParaX Plan Design Review",
                short_description: "Reviews UI and UX decisions in an existing Plan and writes...",
                default_prompt: "Use $parax-plan-design-review for this task.",
            },
            policy: {allow_implicit_invocation: true},
        });
        expect(existsSync(join(canonical, "agents/openai.yaml"))).toBe(true);
    });
});

describe("design entry installed host products", () => {
    for (const [name, display, sections] of [
        ["design-html", "ParaX Design HTML", [["source-and-generation.md", "## Source analysis and output choice"], ["preview-and-finalize.md", "## Render, refine and save"]]],
        ["design-review", "ParaX Design Review", [["intake-and-browser.md", "## Running-page intake and browser setup"], ["audit-and-fix.md", "## Ordered audit and fix loop"]]],
        ["design-consultation", "ParaX Design Consultation", [
            ["intake-and-system.md", "## Optional Research"],
            ["visual-and-publication.md", "## Final Document and Publication"],
        ]],
        ["design-shotgun", "ParaX Design Shotgun", [
            ["exploration.md", "## Source-image Improvement"],
            ["feedback-and-approval.md", "## Optional Plan Writeback"],
        ]],
    ] as const) {
        test(`Claude installs ${name} Sections at their exact runtime pointers`, () => {
            const runtime = join(env.HOME, ".parax/runtimes/claude");
            const discovery = join(env.CLAUDE_CONFIG_DIR, "skills/parax/skills", name);
            const main = readFileSync(join(discovery, "SKILL.md"), "utf8");
            const original = frontmatter(readFileSync(join(source, "skills", name, "SKILL.md"), "utf8"));
            delete original["preamble-tier"];
            expect(frontmatter(main)).toEqual(original);
            for (const [file, heading] of sections) {
                const pointer = join(runtime, "skills", name, "sections", file);
                expect(main).toContain(pointer);
                const text = readFileSync(pointer, "utf8");
                expect(readFileSync(join(discovery, "sections", file), "utf8")).toBe(text);
                expect(text).toContain(heading);
                expect(main + text).toContain(`${runtime}/bin/parax-design.ts`);
                expect(main + text).not.toContain("${PARAX_ROOT}");
                expect(main + text).not.toContain("{{");
            }
        });

        test(`Codex discovers ${name} with inline Sections and matching metadata`, () => {
            const discovered = join(env.HOME, ".codex/skills", `parax-${name}`);
            expect(realpathSync(discovered)).toBe(join(env.HOME, ".parax/runtimes/codex/codex-skills", `parax-${name}`));
            const text = readFileSync(join(discovered, "SKILL.md"), "utf8");
            expect(Object.keys(frontmatter(text))).toEqual(["name", "description"]);
            expect(frontmatter(text)["name"]).toBe(`parax-${name}`);
            for (const [file, heading] of sections) {
                expect(text).toContain(heading);
                expect(text).not.toContain(`/sections/${file}`);
            }
            expect(text).toContain('${PARAX_ROOT:-$HOME/.parax/runtimes/codex}/bin/parax-design.ts" ' + (name === 'design-html' ? 'finalized list' : name === 'design-review' ? 'audit report-finalize' : 'approval read'));
            expect(text).not.toContain("{{");
            expect(text).not.toContain("${PARAX_ROOT}");
            const metadata = Bun.YAML.parse(readFileSync(join(discovered, "agents/openai.yaml"), "utf8"));
            expect(metadata).toMatchObject({
                interface: {display_name: display, default_prompt: `Use $parax-${name} for this task.`, short_description: expect.stringMatching(/\S+/)},
                policy: {allow_implicit_invocation: true},
            });
        });
    }
});
