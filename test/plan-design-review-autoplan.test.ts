/**
 * @fileoverview 核对设计评审内联时对共用工作稿和父级交接的处理
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {getHostConfig} from "../hosts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";

const root = join(import.meta.dir, "../skills/plan-design-review");
const template = readFileSync(join(root, "SKILL.md.tmpl"), "utf8");
const section = readFileSync(join(root, "sections/review-sections.md.tmpl"), "utf8");

describe.each(["claude", "codex"])("inline design handoff on %s", (hostName) => {
    const host = getHostConfig(hostName);
    const main = renderTemplate(template, "plan-design-review", host);
    const phases = hostName === "claude" ? renderTemplate(section, "plan-design-review", host) : main;

    test("reconciles affected references without deleting or publishing the parent's no-UI draft", () => {
        const gate = main.slice(main.indexOf("### UI Scope Gate"), main.indexOf("## Phase 2: Design Assessment"));
        expect(main).toContain("Start at the system audit; skip standalone context, selection, and preparation");
        expect(gate).toContain("PLAN_SNAPSHOT.approvedMockups");
        expect(gate).toContain("Do not publish conflicting references or pass them to Case as synchronized");
        expect(gate).toContain("leave the shared draft intact, return `designReview=null` and `DESIGN_REVIEW_TASKS_INPUT=none`");
    });

    test("returns the staged tasks, actual review and visual outcomes before standalone publication", () => {
        const start = phases.indexOf("### Stage Implementation Tasks");
        const end = phases.indexOf("### Publish the Business Plan", start);
        const staged = phases.slice(start, end).replace(/\s+/g, " ");
        expect(staged).toContain("replace-tasks");
        expect(staged).toContain("DESIGN_REVIEW_TASKS_INPUT");
        expect(staged).toContain("`status`, `unresolved`, `issuesFound`, `visualStatus`");
        expect(staged).toMatch(/`status`: `clean` or `issues_found`;/);
        expect(staged).toMatch(/`visualStatus`: `pass`, `fail`, `unchecked` or `unavailable`/);
        expect(staged).toContain("`unresolved <= issuesFound`");
        expect(staged).toMatch(/`clean` requires zero unresolved decisions; `fail` requires `issues_found`/);
        expect(staged).toContain("Return the actual outside-check source, including `unavailable`");
        expect(main).not.toContain("without outside checks");
        expect(main).toContain(`parax-agent.ts" --host ${hostName} run review --agent "$REVIEW_AGENT"`);
        expect(staged).not.toContain("publish-revision");
        expect(main).toContain("if undecided, settle only that choice in the same feedback conversation (inline: parent Taste)");
    });
});
