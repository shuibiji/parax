/**
 * @fileoverview 核对 Codex 三种模式的分段、公共接线和结果使用规则
 */
import {claudeProductRoot} from "./helpers/autoplan-dual-voice.ts";
import {describe, expect, test} from "bun:test";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {getHostConfig} from "../hosts";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "../skills/codex");
const modes = ["review-mode", "challenge-mode", "consult-mode"];
const source = readFileSync(join(ROOT, "SKILL.md.tmpl"), "utf8");
const manifest = JSON.parse(readFileSync(join(ROOT, "sections/manifest.json"), "utf8"));

test("Codex connects the existing generators once in the contracted order", () => {
    expect([...source.matchAll(/\{\{(\w+)(?::([\w-]+))?\}\}/g)].map((match) => match[0])).toEqual([
        "{{PREAMBLE}}", "{{BASE_BRANCH_DETECT}}", "{{REVIEW_HOST}}", "{{SECTION_INDEX:codex}}",
        "{{REVIEW_HOST}}", "{{REVIEW_HOST}}", "{{REVIEW_HOST}}",
        "{{PLAN_SELECTION_POLICY:skip}}", "{{SECTION:review-mode}}", "{{SECTION:challenge-mode}}",
        "{{SECTION:consult-mode}}", "{{PLAN_FILE_REVIEW_REPORT}}", "{{EXIT_PLAN_MODE_GATE}}",
    ]);
    expect(source).toContain("preamble-tier: 2");
    expect(manifest.sections.map((section: {id: string; file: string}) => [section.id, section.file]))
        .toEqual(modes.map((mode) => [mode, `${mode}.md`]));
});

describe("Codex generated mode contract", () => {
    const entry = readFileSync(join(claudeProductRoot(), "skills/codex/SKILL.md"), "utf8").replace(/\s+/g, " ");
    test("limits the standalone entry and honors state-write restrictions", () => {
        expect(entry).toContain("Available on Claude, Codex and AGY.");
        for (const host of ["claude", "codex", "agy"]) {
            const output = renderTemplate(source, "codex", {...getHostConfig("claude"), name: host});
            expect(output).toContain(`--host ${host} preflight`);
            expect(output).not.toContain("Claude Code only");
        }
        const startup = source.slice(0, source.indexOf("{{PREAMBLE}}"));
        expect(startup).toContain("Keep the original `PARAX_STATE_ROOT`");
        expect(startup).toContain("`PARAX_CODEX_NO_PROBE_CACHE=1 PARAX_CODEX_EXPLICIT=1` for `bin/parax-agent.ts` preflight");
        expect(entry).toContain("skip the ledger, timeout learning, Consult pointer changes, Plan report");
        expect(entry).toContain("Ordinary read-only code review retains authorized bookkeeping");
    });
    test("custom commit review includes cleanly merged changes relative to the first parent", () => {
        const review = readFileSync(join(claudeProductRoot(), "skills/codex/sections/review-mode.md"), "utf8");
        const commit = review.split('scope === "commit"')[1]!.split("} else")[0]!;
        expect(commit).toMatch(/git\(\["show", .*"--diff-merges=first-parent".*ref, "--"\]\)/);
    });
    test("the review writer stores the branch in the database", () => {
        expect(entry).toContain("`parax_reviews.branch`");
        expect(entry).not.toContain("branch file");
    });
    test("preserves incomplete output and limits model migration to one retry", () => {
        expect(entry).toContain("label it partial and show it in full");
        expect(entry).toContain("retry the selected mode once");
        expect(entry).toContain("no advisory, no Plan report, no dependent exit");
    });
});
