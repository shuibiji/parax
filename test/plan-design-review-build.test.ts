/**
 * @fileoverview 验证 Plan Design Review 的生成结构和宿主产物合同
 */
import {describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";

import {codexSkillPath} from "./helpers/generated-host-products.ts";

import {getHostConfig} from "../hosts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {generateLlmsTxt} from "../scripts/gen-llms-txt.ts";
import {genAntiShortcut} from "../scripts/resolvers/gen-anti-shortcut.ts";
import {genDesignSetup, genDesignShotgunLoop, genDesignOutsideVoices} from "../scripts/resolvers/gen-design-runtime.ts";
import type {BuildContext} from "../scripts/resolvers";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");
// Plan Design Review 产物路径
const SKILL_DIR = join(ROOT, "skills", "plan-design-review");
const TEMPLATE = join(SKILL_DIR, "SKILL.md.tmpl");
const GENERATED = join(SKILL_DIR, "SKILL.md");
const SECTION_TEMPLATE = join(SKILL_DIR, "sections", "review-sections.md.tmpl");
const SECTION_GENERATED = join(SKILL_DIR, "sections", "review-sections.md");
const MANIFEST = join(SKILL_DIR, "sections", "manifest.json");
// Claude 产物构建上下文
const CONTEXT: BuildContext = {
    skillName: "plan-design-review",
    tier: 2,
    runtimeRootVar: "${PARAX_ROOT}",
    binDir: "${PARAX_ROOT}/bin",
    explainLevel: "default",
    hostName: "claude",
};

/**
 * 读取并确认产物文件存在
 * @param path 产物路径
 * @returns 文件正文
 */
function requireText(path: string): string {
    expect(existsSync(path), `missing product file: ${path}`).toBe(true);
    return existsSync(path) ? readFileSync(path, "utf8") : "";
}

/**
 * 列出所有包含模板的 Skill
 * @returns 按名称排序的 Skill
 */
function skillTemplates(): string[] {
    return readdirSync(join(ROOT, "skills"), {withFileTypes: true})
        .filter((entry) => entry.isDirectory())
        .filter((entry) => existsSync(join(ROOT, "skills", entry.name, "SKILL.md.tmpl")))
        .map((entry) => entry.name)
        .sort((a, b) => a.localeCompare(b));
}

describe("plan-design-review build contract", () => {
    test("the skill ships a template, generated product, section pair, and passive manifest", () => {
        for (const path of [
            TEMPLATE,
            GENERATED,
            SECTION_TEMPLATE,
            SECTION_GENERATED,
            MANIFEST,
        ]) {
            expect(existsSync(path), `missing product file: ${path}`).toBe(true);
        }

        const manifest = existsSync(MANIFEST)
            ? JSON.parse(readFileSync(MANIFEST, "utf8")) as Record<string, unknown>
            : {};
        expect(manifest["skill"]).toBe("plan-design-review");
        expect(manifest).not.toHaveProperty("applies_when");
        expect(manifest).not.toHaveProperty("required_for");
        expect(manifest["sections"]).toEqual([
            {
                id: "review-sections",
                file: "review-sections.md",
                title: "Technical design review, publication, and completion",
                trigger: "starting Phase 4–6 after all visual choices and optional independent checks",
            },
        ]);
    });

    test("the template uses the shared section and host-aware design runtime resolvers", () => {
        const template = requireText(TEMPLATE);
        expect(template).toContain("{{SECTION_INDEX:plan-design-review}}");
        expect(template).toContain("{{SECTION:review-sections}}");
        for (const token of ["DESIGN_SETUP", "DESIGN_SHOTGUN_LOOP", "DESIGN_OUTSIDE_VOICES"]) {
            expect(template).toContain(`{{${token}}}`);
        }
    });

    test("Claude renders a section pointer while Codex receives the section inline", () => {
        const template = requireText(TEMPLATE);
        if (!template) {
            return;
        }
        const claude = renderTemplate(template, "plan-design-review", getHostConfig("claude"));
        const codex = renderTemplate(template, "plan-design-review", getHostConfig("codex"));

        expect(claude).toContain("/skills/plan-design-review/sections/review-sections.md");
        expect(claude).toContain("**STOP.** Before starting Phase 4–6 after all visual choices and optional independent checks");
        expect(claude).not.toContain("### Pass 7: Unresolved Design Decisions");

        expect(codex).toContain("### Pass 7: Unresolved Design Decisions");
        expect(codex).not.toContain("/skills/plan-design-review/sections/review-sections.md");
        expect(codex).toContain("Use the current Codex host's `$imagegen`");

        expect(claude).not.toContain("{{");
        expect(codex).not.toContain("{{");
    });

    test.each(["claude", "codex"])("%s loads the shared anti-shortcut clause before finding decisions", (hostName) => {
        const text = requireText(hostName === "claude" ? GENERATED : codexSkillPath("plan-design-review"));
        const clause = genAntiShortcut("plan-design-review");
        expect(text.split(clause)).toHaveLength(2);
        expect(text.indexOf(clause)).toBeLessThan(text.indexOf(hostName === "claude" ? "**STOP.** Before starting Phase 4" : "## Phase 4: Technical Design Review"));
        expect(requireText(TEMPLATE).split("{{ANTI_SHORTCUT}}")).toHaveLength(2);
    });

    test.each(["claude", "codex"])("%s keeps text-only and unavailable reviews on their post-pass text path", (hostName) => {
        const text = requireText(hostName === "claude" ? SECTION_GENERATED : codexSkillPath("plan-design-review"));
        const start = text.indexOf("### Post-pass Mockup Update");
        const end = text.indexOf("## Phase 5: Finalize and Publish", start);
        expect(start).toBeGreaterThan(-1);
        expect(end).toBeGreaterThan(start);
        const postPass = text.slice(start, end).replace(/\s+/g, " ");
        const textPath = "For this review's explicit text-only or unavailable-backend path, compare any retained image records with the final text constraints. Update their Notes only as confirmed by the user; if no images remain, report that there is no mockup to update. Keep this review on its text path without re-entering image generation.";
        expect(postPass).toContain(textPath);
        const visualPath = "For this review's visual path, if important changes exist, use one AskUserQuestion:";
        expect(postPass.indexOf(visualPath)).toBeGreaterThan(postPass.indexOf(textPath));
        expect(postPass.indexOf("**Regenerate**")).toBeGreaterThan(postPass.indexOf(visualPath));
    });

    test.each(["claude", "codex"])("%s keeps pending TODOs outside the exit gate and resumes the original Add", (hostName) => {
        const main = requireText(hostName === "claude" ? GENERATED : codexSkillPath("plan-design-review"));
        const section = hostName === "claude" ? requireText(SECTION_GENERATED) : main;
        const pending = section.indexOf("Pending TODOs are not exit conditions");
        expect(pending).toBeGreaterThan(-1);
        expect(section.indexOf('write-plan-design-review "$PLAN_FILE"', pending)).toBeGreaterThan(pending);
        const gate = main.indexOf("## EXIT PLAN MODE GATE (BLOCKING)");
        expect(gate).toBeGreaterThan(-1);
        const resumed = main.indexOf("After the gate and actual exit from restricted Plan Mode", gate);
        expect(resumed).toBeGreaterThan(gate);
        expect(main.slice(resumed)).toContain("retained Add input and original `sourceKey`");
    });

    test("the real Claude section build inherits the owning Skill context", () => {
        const root = mkdtempSync(join(tmpdir(), "pd-context-"));
        try {
            for (const dir of ["home", "state", "tmp"]) {
                mkdirSync(join(root, dir));
            }
            const probe = join(root, "context-probe.ts");
            writeFileSync(probe, `import {RESOLVERS} from ${JSON.stringify(join(ROOT, "scripts/resolvers/index.ts"))};
const original = RESOLVERS.PARAX_REVIEW_LOG;
RESOLVERS.PARAX_REVIEW_LOG = (ctx, arg) => {
    if (ctx.skillName === "plan-design-review") {
        console.log("SECTION_CONTEXT=" + JSON.stringify(ctx));
    }
    return original(ctx, arg);
};
`);
            const result = spawnSync("bun", ["--preload", probe, join(ROOT, "scripts/gen-skill-docs.ts"), "--dry-run"], {
                cwd: ROOT, encoding: "utf8", timeout: 30_000,
                env: {...process.env, PARAX_HOST: "claude", HOME: join(root, "home"), PARAX_STATE_ROOT: join(root, "state"), TMPDIR: join(root, "tmp")},
            });
            const contexts = result.stdout.split("\n").filter((line) => line.startsWith("SECTION_CONTEXT=")).map((line) => JSON.parse(line.slice("SECTION_CONTEXT=".length)));
            expect(contexts).toEqual([{...CONTEXT, binDir: "${PARAX_ROOT}/bin/", model: "claude"}]);
            expect(result.status, result.stderr).toBe(0);
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

    test("the direct design blocks select the backend and optional checks for each host", () => {
        const claude = genDesignSetup(CONTEXT);
        const codex = genDesignSetup({...CONTEXT, hostName: "codex"});
        expect(claude).toContain('parax-design.ts" imagegen');
        expect(codex).toContain("current Codex host's `$imagegen`");
        for (const hostName of ["claude", "codex"]) {
            const loop = genDesignShotgunLoop({...CONTEXT, hostName});
            for (const command of ["compare", "feedback read", "board reload", "approval write", "approval read"]) {
                expect(loop).toContain(`parax-design.ts" ${command}`);
            }
        }
        expect(genDesignOutsideVoices(CONTEXT)).toContain("write-design-outside-voices");
        expect(genDesignOutsideVoices({...CONTEXT, hostName: "codex"})).toBe("");
    });

    test("renders the standalone Codex answer and its consumption instructions", () => {
        const text = genDesignOutsideVoices(CONTEXT);
        expect(text).toContain("Use only the final quoted answer under `CODEX SAYS:` from a successful call");
        expect(requireText(GENERATED)).toContain(text);
    });

    test("requires visible synthesis before the independent-check audit write", () => {
        const text = genDesignOutsideVoices(CONTEXT).replace(/\s+/g, " ");
        const synthesis = text.indexOf("Present the completed scorecard and findings to the user before invoking the audit writer");
        expect(synthesis).toBeGreaterThan(text.indexOf("LITMUS SCORECARD"));
        expect(text.indexOf("write-design-outside-voices")).toBeGreaterThan(synthesis);
    });

    test("generated Claude and Codex products carry host-correct image generation instructions", () => {
        const claude = requireText(GENERATED);
        const codexPath = codexSkillPath("plan-design-review");
        const codex = requireText(codexPath);
        const metadataPath = join(dirname(codexPath), "agents", "openai.yaml");

        expect(claude).toContain('parax-design.ts" imagegen');
        expect(claude).not.toContain("Use the current Codex host's `$imagegen`");
        expect(codex).toContain("Use the current Codex host's `$imagegen`");
        expect(existsSync(metadataPath), `missing Codex metadata: ${metadataPath}`).toBe(true);
    });

    test("llms.txt discovers all templated skills including plan-design-review", () => {
        const generated = generateLlmsTxt({root: ROOT, strict: true});
        expect(generated.skills.map((skill) => skill.name).sort()).toEqual(skillTemplates());
        expect(generated.skills.map((skill) => skill.name)).toContain("plan-design-review");
        expect(generated.content).toContain(
            "[plan-design-review](skills/plan-design-review/SKILL.md)",
        );
        expect(readFileSync(join(ROOT, "llms.txt"), "utf8")).toBe(generated.content);
    });
});
