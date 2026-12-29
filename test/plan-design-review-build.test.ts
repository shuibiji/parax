/**
 * @fileoverview 验证 Plan Design Review 的生成结构和宿主产物合同
 */
import {describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";

import {codexSkillPath} from "./helpers/generated-host-products.ts";

import {getHostConfig} from "../hosts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {genAntiShortcut} from "../scripts/resolvers/gen-anti-shortcut.ts";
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
    binDir: "${PARAX_ROOT}/bin/",
    model: getHostConfig("claude").defaultModel,
    hostName: "claude",
};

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

        const manifest = JSON.parse(readFileSync(MANIFEST, "utf8")) as Record<string, unknown>;
        expect(manifest["skill"]).toBe("plan-design-review");
        expect(manifest).not.toHaveProperty("applies_when");
        expect(manifest).not.toHaveProperty("required_for");
        expect(manifest["sections"]).toEqual([
            {
                id: "review-sections",
                file: "review-sections.md",
                title: "Technical design review, publication, and completion",
                trigger: expect.stringMatching(/Phase 1.*approved reference changes.*Phase 4 through 6/),
            },
        ]);
    });

    test("the template uses the shared section and host-aware design runtime resolvers", () => {
        const template = readFileSync(TEMPLATE, "utf8");
        expect(template).toContain("{{SECTION_INDEX:plan-design-review}}");
        expect(template).toContain("{{SECTION:review-sections}}");
        expect(template.split("{{ANTI_SHORTCUT}}")).toHaveLength(2);
        expect(template.split("{{PRIOR_LEARNINGS}}")).toHaveLength(2);
        const learnings = template.indexOf("{{PRIOR_LEARNINGS}}");
        expect(learnings).toBeGreaterThan(template.indexOf("{{ANTI_SHORTCUT}}"));
        expect(learnings).toBeLessThan(template.indexOf("{{SECTION_INDEX:plan-design-review}}"));
        for (const token of ["DESIGN_SETUP", "DESIGN_SHOTGUN_LOOP", "DESIGN_OUTSIDE_VOICES"]) {
            expect(template).toContain(`{{${token}}}`);
        }
    });

    test("Claude renders a section pointer while Codex receives the section inline", () => {
        const template = readFileSync(TEMPLATE, "utf8");
        const claude = renderTemplate(template, "plan-design-review", getHostConfig("claude"));
        const codex = renderTemplate(template, "plan-design-review", getHostConfig("codex"));

        expect(claude).toContain("/skills/plan-design-review/sections/review-sections.md");
        expect(claude).toMatch(/\*\*STOP\.\*\* Before entering the Phase 1 route[^.]+execute only its Phase 1 route\. Before starting Phase 4 through 6/);
        expect(claude).not.toContain("### Pass 7: Unresolved Design Decisions");
        for (const body of [readFileSync(SECTION_GENERATED, "utf8"), codex]) {
            const start = body.indexOf("**Phase 1:**");
            const end = body.indexOf("**Phase 4:**", start);
            expect(start).toBeGreaterThan(-1);
            expect(end).toBeGreaterThan(start);
            const route = body.slice(start, end);
            expect(route).toMatch(/only \*\*Merge Approved Mockups\*\*.*UI Scope Gate/);
            expect(route).toMatch(/Only a standalone or managed no-UI.*\*\*Publish the Business Plan\*\*.*Skip all other steps/);
        }

        expect(codex).toContain("### Pass 7: Unresolved Design Decisions");
        expect(codex).not.toContain("/skills/plan-design-review/sections/review-sections.md");
        expect(codex).toContain("Use the current Codex host's `$imagegen`");

        expect(claude).not.toContain("{{");
        expect(codex).not.toContain("{{");
    });

    test.each(["claude", "codex"])("%s loads the shared anti-shortcut clause before finding decisions", (hostName) => {
        const text = readFileSync(hostName === "claude" ? GENERATED : codexSkillPath("plan-design-review"), "utf8");
        const clause = genAntiShortcut("plan-design-review", hostName);
        expect(text.split(clause)).toHaveLength(2);
        const learnings = text.indexOf("_Prior learnings_:");
        expect(learnings).toBeGreaterThan(text.indexOf(clause));
        expect(learnings).toBeLessThan(text.indexOf(hostName === "claude" ? "**STOP.** Before entering the Phase 1 route" : "## Phase 4: Technical Design Review"));
    });

    test.each(["claude", "codex"])("%s keeps text-only and unavailable reviews on their post-pass text path", (hostName) => {
        const text = readFileSync(hostName === "claude" ? SECTION_GENERATED : codexSkillPath("plan-design-review"), "utf8");
        const start = text.indexOf("### Post-pass Mockup Update");
        const end = text.indexOf("## Phase 5: Finalize and Publish", start);
        expect(start).toBeGreaterThan(-1);
        expect(end).toBeGreaterThan(start);
        const postPass = text.slice(start, end).replace(/\s+/g, " ");
        const [before, visualPath] = postPass.split("For this review's visual path");
        expect(before).toMatch(/text-only or unavailable-backend/);
        expect(before).toContain("Notes");
        expect(before).not.toContain("**Regenerate**");
        expect(visualPath).toContain("**Regenerate**");
        expect(visualPath).toContain("**Keep current mockups**");
    });

    test.each(["claude", "codex"])("%s keeps pending TODOs outside the exit gate and resumes the original Add", (hostName) => {
        const main = readFileSync(hostName === "claude" ? GENERATED : codexSkillPath("plan-design-review"), "utf8");
        const section = hostName === "claude" ? readFileSync(SECTION_GENERATED, "utf8") : main;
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
            // 同次构建分别记录主模板与分段独有的解析器实参
            writeFileSync(probe, `/**
 * @fileoverview 捕获设计评审主模板与分段的构建上下文
 */
import {RESOLVERS} from ${JSON.stringify(join(ROOT, "scripts/resolvers/index.ts"))};
for (const key of ["ANTI_SHORTCUT", "PARAX_REVIEW_LOG"]) {
    const original = RESOLVERS[key];
    RESOLVERS[key] = (ctx, arg) => {
        if (ctx.skillName === "plan-design-review") {
            console.log(key + "=" + JSON.stringify(ctx));
        }
        return original(ctx, arg);
    };
}
`);
            const result = spawnSync("bun", ["--preload", probe, join(ROOT, "scripts/gen-skill-docs.ts"), "--dry-run"], {
                cwd: ROOT, encoding: "utf8", timeout: 30_000,
                env: {...process.env, PARAX_HOST: "claude", HOME: join(root, "home"), PARAX_STATE_ROOT: join(root, "state"), TMPDIR: join(root, "tmp")},
            });
            expect(result.status, result.stderr).toBe(0);
            const lines = result.stdout.split("\n");
            const main = lines.filter(line => line.startsWith("ANTI_SHORTCUT=")).map(line => JSON.parse(line.slice("ANTI_SHORTCUT=".length)));
            const section = lines.filter(line => line.startsWith("PARAX_REVIEW_LOG=")).map(line => JSON.parse(line.slice("PARAX_REVIEW_LOG=".length)));
            expect(main).toEqual([CONTEXT]);
            expect(section).toEqual(main);
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

    test("generated Claude and Codex products carry host-correct image generation instructions", () => {
        const claude = readFileSync(GENERATED, "utf8");
        const codexPath = codexSkillPath("plan-design-review");
        const codex = readFileSync(codexPath, "utf8");
        const metadataPath = join(dirname(codexPath), "agents", "openai.yaml");

        expect(claude).toContain('parax-agent.ts" --host claude run review --agent "$REVIEW_AGENT"');
        expect(codex).toContain('parax-agent.ts" --host codex run review --agent "$REVIEW_AGENT"');
        expect(claude).toContain('parax-design.ts" imagegen');
        expect(claude).not.toContain("Use the current Codex host's `$imagegen`");
        expect(codex).toContain("Use the current Codex host's `$imagegen`");
        expect(existsSync(metadataPath), `missing Codex metadata: ${metadataPath}`).toBe(true);
    });
});
