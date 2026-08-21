import {afterEach, describe, expect, test} from "bun:test";
import {mkdtempSync, rmSync, utimesSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";
import {locate, selectPlan} from "../bin/parax-plan-locate.ts";

const dirs: string[] = [];

function fixture(): string {
    const dir = mkdtempSync(join(tmpdir(), "parax-plan-selection-"));
    dirs.push(dir);
    return dir;
}

function plan(dir: string, name: string): string {
    const path = join(dir, name);
    writeFileSync(path, "# Plan\n");
    return path;
}

afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, {recursive: true, force: true});
});

describe("project-level plan fallback selection", () => {
    test("one current-origin plan wins over unrelated project candidates", () => {
        const dir = fixture();
        plan(dir, "u-feature-auth-plan-20260820-100000.md");
        plan(dir, "u-main-plan-20260819-100000.md");
        const result = locate({
            dir,
            branchKey: "feature-auth",
            branchKeys: ["main", "feature-auth"],
        });
        const selected = selectPlan(result);
        expect(basename(selected.selected!)).toBe("u-feature-auth-plan-20260820-100000.md");
        expect(selected.reason).toBe("origin");
    });

    test("one project plan can be used after switching branches", () => {
        const dir = fixture();
        plan(dir, "u-main-plan-20260820-100000.md");
        const selected = selectPlan(locate({
            dir,
            branchKey: "feature-auth",
            branchKeys: ["main", "feature-auth"],
        }));
        expect(basename(selected.selected!)).toBe("u-main-plan-20260820-100000.md");
        expect(selected.reason).toBe("only-project-candidate");
    });

    test("multiple equally credible plans require a choice instead of newest mtime", () => {
        const dir = fixture();
        const first = plan(dir, "u-main-plan-20260819-100000.md");
        plan(dir, "u-other-plan-20260820-100000.md");
        utimesSync(first, new Date(2030, 0, 1), new Date(2030, 0, 1));
        const selected = selectPlan(locate({
            dir,
            branchKey: "feature-auth",
            branchKeys: ["main", "other", "feature-auth"],
        }));
        expect(selected.selected).toBeNull();
        expect(selected.reason).toBe("choice-required");
        expect(selected.candidates.map((path) => basename(path)).sort()).toEqual([
            "u-main-plan-20260819-100000.md",
            "u-other-plan-20260820-100000.md",
        ]);
    });

    test("multiple plans from the current origin branch also require a choice", () => {
        const dir = fixture();
        plan(dir, "u-main-plan-20260819-100000.md");
        plan(dir, "u-main-plan-20260820-100000.md");
        const selected = selectPlan(locate({
            dir,
            branchKey: "main",
            branchKeys: ["main"],
        }));
        expect(selected.selected).toBeNull();
        expect(selected.reason).toBe("choice-required");
        expect(selected.candidates).toHaveLength(2);
    });
});
