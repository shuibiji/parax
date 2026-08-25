// Tier: gate · Cost: free · Method: template/resolver/generated-host contracts and forbidden-concept mutations.
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";

import {genQaMethodology} from "../scripts/resolvers/gen-qa-methodology.ts";
import {RESOLVERS} from "../scripts/resolvers/index.ts";
import {TODOS_SKILL_ACCESS} from "../scripts/resolvers/gen-todos-policy.ts";

const ROOT = join(import.meta.dir, "..");
const SKILLS = ["qa", "qa-only"] as const;
const read = (path: string): string => readFileSync(join(ROOT, path), "utf8");
const FORBIDDEN = /\b(?:expert|army|persona|viewpoint|reviewer|role)\b/i;

function products(skill: (typeof SKILLS)[number]): string[] {
    return [
        `skills/${skill}/SKILL.md.tmpl`,
        `skills/${skill}/SKILL.md`,
        `.agents/skills/parax-${skill}/SKILL.md`,
    ];
}

function completeClaudeProduct(skill: (typeof SKILLS)[number]): string {
    const manifest = JSON.parse(read(`skills/${skill}/sections/manifest.json`)) as {
        sections: Array<{file: string}>;
    };
    return [
        read(`skills/${skill}/SKILL.md`),
        ...manifest.sections.map((section) => read(`skills/${skill}/sections/${section.file}`)),
    ].join("\n");
}

describe("QA generated contracts", () => {
    test("uses one closed shared methodology with distinct baseline, repair, and Ship fragments", () => {
        expect(RESOLVERS.QA_METHODOLOGY).toBeDefined();
        const baseline = genQaMethodology("baseline");
        const repair = genQaMethodology("repair");
        const ship = genQaMethodology("ship");
        expect(baseline).toContain("browser | http | command | visual");
        expect(baseline).toContain("PASS | FAIL | UNVERIFIED | NOT_APPLICABLE");
        expect(baseline).toContain("parax-qa-run.ts init");
        expect(baseline).toContain("parax-qa-run.ts record");
        expect(baseline).toContain("parax-qa-run.ts finalize");
        expect(baseline).toContain('"comparisons"');
        expect(baseline).toContain("evidence/visual/screenshots/");
        expect(baseline).toMatch(/initializes,\s+compares\s+every exact target, and finalizes/);
        expect(baseline).toContain("Tests and process exits determine status");
        expect(repair).toContain("RED");
        expect(repair).toContain('kind:"supersede"');
        expect(repair).toContain("write-time checklists");
        expect(repair).toContain("parax-todos.ts");
        expect(repair).toContain("one issue-owned commit");
        expect(ship).toContain("report-only");
        expect(ship).toContain("frozen `PLAN_PATH`");
        expect(ship).toContain("owner=ship");
        expect(() => genQaMethodology("missing")).toThrow(/baseline.*repair.*ship/i);
        for (const body of [baseline, repair, ship]) expect(body).not.toMatch(FORBIDDEN);
    });

    test("wires direct and Ship products without copying shared prose", () => {
        const qa = read("skills/qa/SKILL.md.tmpl");
        const only = read("skills/qa-only/SKILL.md.tmpl");
        const ship = read("skills/ship/sections/plan-completion.md.tmpl");
        expect(qa.match(/\{\{QA_METHODOLOGY:baseline\}\}/g)).toHaveLength(1);
        expect(qa.match(/\{\{QA_METHODOLOGY:repair\}\}/g)).toHaveLength(1);
        expect(only.match(/\{\{QA_METHODOLOGY:baseline\}\}/g)).toHaveLength(1);
        expect(only).not.toContain("QA_METHODOLOGY:repair");
        expect(ship.match(/\{\{QA_METHODOLOGY:ship\}\}/g)).toHaveLength(1);
        expect(ship.indexOf("{{QA_METHODOLOGY:ship}}")).toBeGreaterThan(ship.indexOf("{{SHIP_PLAN_VERIFICATION}}"));
    });

    test("generates Claude sections and inlined Codex products for both direct Skills", () => {
        for (const skill of SKILLS) {
            for (const path of products(skill)) expect(existsSync(join(ROOT, path)), path).toBe(true);
            const manifest = JSON.parse(read(`skills/${skill}/sections/manifest.json`)) as {
                skill: string;
                sections: Array<{file: string}>;
            };
            expect(manifest.skill).toBe(skill);
            expect(manifest.sections.length).toBeGreaterThanOrEqual(2);
            for (const section of manifest.sections) {
                expect(existsSync(join(ROOT, "skills", skill, "sections", `${section.file}.tmpl`))).toBe(true);
                expect(existsSync(join(ROOT, "skills", skill, "sections", section.file))).toBe(true);
            }
            const claude = completeClaudeProduct(skill);
            const codex = read(`.agents/skills/parax-${skill}/SKILL.md`);
            for (const body of [claude, codex]) {
                expect(body).toContain("A missing Plan is valid");
                expect(body).toContain("parax-qa-run.ts");
                expect(body).not.toMatch(FORBIDDEN);
                expect(body).not.toMatch(/[㐀-鿿]/);
            }
        }
    });

    test("keeps QA-only read-only and full QA decision-gated for TODO access", () => {
        expect(TODOS_SKILL_ACCESS).toMatchObject({qa: "read-write", "qa-only": "read"});
        expect(completeClaudeProduct("qa-only")).toContain("Do not write, annotate, reorganize, or complete");
        expect(completeClaudeProduct("qa")).toContain("Add or Skip");
    });

    test("names business boundaries without forbidden packaging concepts", () => {
        const sources = [
            "scripts/resolvers/gen-qa-methodology.ts",
            "skills/qa/SKILL.md.tmpl",
            "skills/qa-only/SKILL.md.tmpl",
            "skills/qa/sections/intake.md.tmpl",
            "skills/qa/sections/execute-and-evidence.md.tmpl",
            "skills/qa/sections/repair-and-regression.md.tmpl",
            "skills/qa/sections/report-and-todos.md.tmpl",
            "skills/qa-only/sections/intake.md.tmpl",
            "skills/qa-only/sections/execute-and-report.md.tmpl",
        ];
        for (const path of sources) expect(read(path), path).not.toMatch(FORBIDDEN);
        const mutated = genQaMethodology("baseline").replace("real observable boundary", "expert viewpoint");
        expect(mutated).toMatch(FORBIDDEN);
    });
});
