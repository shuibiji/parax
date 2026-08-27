// Tier: gate · Cost: free · Method: Claude and Codex generated static-review contract plus mutation guards.
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const CLAUDE = join(ROOT, "skills/ship/sections/design-review-lite.md");
const CODEX = join(ROOT, ".agents/skills/ship/SKILL.md");

function problems(text: string): string[] {
    const issues: string[] = [];
    const normalized = text.replace(/\s+/g, " ");
    for (const marker of [
        "user-visible frontend files or design-system changes",
        "Backend-only, docs-only, test-only, and generated metadata diffs skip it without a ledger row",
        "static diff pass, not a browser review",
        "design-token and configured Design/Plan direction consistency",
        "keyboard reachability",
        "responsive rules",
        "loading, empty, error, disabled, hover, focus, and validation states",
        "Fix-First",
        "recommend `/design-review`",
        '"type":"design-review-lite"',
        '"frontend_files":N',
        '"mechanical_issues":N',
        '"unresolved_visual_recommendations":N',
        "must omit `plan`",
    ]) {
        if (!normalized.includes(marker)) issues.push(`missing ${marker}`);
    }
    if (/browser, screenshot comparison, or full Design review ran/.test(normalized) === false) {
        issues.push("missing no-browser claim");
    }
    return issues;
}

describe("Design Review Lite", () => {
    test("runs only for frontend diffs and records branch-scoped static evidence", () => {
        for (const [name, path] of [["claude", CLAUDE], ["codex", CODEX]] as const) {
            expect(problems(readFileSync(path, "utf8")), name).toEqual([]);
        }
    });

    test("keeps visual judgment out of the mechanical defect path", () => {
        const text = readFileSync(CLAUDE, "utf8");
        expect(text).toContain("Do not call a visual preference a defect from source alone");
        expect(text).toContain("visual recommendations stay counted separately");
        expect(text).toContain("never replaces a full running-page Design review");
        expect(text).toContain("parax-design.ts audit list");
    });

    test("the checklist guard fails when responsive coverage is removed", () => {
        const source = readFileSync(CLAUDE, "utf8");
        const mutated = source.replace("responsive rules", "layout notes");
        expect(mutated).not.toBe(source);
        expect(problems(mutated)).toContain("missing responsive rules");
    });
});
