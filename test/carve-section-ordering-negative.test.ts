/**
 * @fileoverview 验证分段顺序守卫能拒绝损坏的 Skill 骨架
 */
import {afterEach, describe, expect, test} from "bun:test";
import {appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import type {CarveGuard} from "./helpers/skill-coverage-registry.ts";
import {checkCarveOrdering} from "./helpers/carve-guard-checks.ts";

let roots: string[] = [];

afterEach(() => {
    for (const root of roots) {
        rmSync(root, {recursive: true, force: true});
    }
    roots = [];
});

const guard: CarveGuard = {
    skill: "demo",
    expectedSections: ["one.md", "two.md"],
    requiredReads: ["one.md"],
    scenario: "demo",
    behavioral: "prompt",
    staticInvariants: {
        mustStayInSkeleton: ["## Setup"],
        mustPrecedeStop: ["ORDER_DECISION"],
        mustMoveToSection: ["HEAVY_BODY"],
        gateAfterStop: "FINAL_GATE",
    },
};

/**
 * 配置损坏的分段夹具
 */
interface FixtureChange {
    manifest?: string[];
    stops?: string[];
    decisionAfterStop?: boolean;
    leak?: boolean;
    gateBeforeLastStop?: boolean;
    generated?: boolean;
    orphanHoldsBody?: boolean;
    malformedRow?: boolean;
    extraStop?: boolean;
}

/**
 * 创建分段顺序测试夹具
 * @param change 要注入的结构变化
 * @returns 临时仓库根目录
 */
function fixture(change: FixtureChange = {}): string {
    const root = mkdtempSync(join(tmpdir(), "parax-carve-negative-"));
    roots.push(root);
    const skillDir = join(root, "skills", "demo");
    const sectionDir = join(skillDir, "sections");
    mkdirSync(sectionDir, {recursive: true});
    const manifest = change.manifest ?? ["one.md", "two.md"];
    const rows: unknown[] = manifest.map((file) => ({
        id: file.slice(0, -3),
        file,
        title: file,
        trigger: file,
    }));
    if (change.malformedRow) {
        rows.push({id: "broken", title: "Broken", trigger: "broken"});
    }
    writeFileSync(
        join(sectionDir, "manifest.json"),
        JSON.stringify({skill: "demo", sections: rows}),
    );
    const header = change.generated === false ? "" : "<!-- AUTO-GENERATED -->\n";
    writeFileSync(
        join(sectionDir, "one.md"),
        change.orphanHoldsBody ? `${header}MOVED_ELSEWHERE\n` : `${header}HEAVY_BODY\n`,
    );
    writeFileSync(join(sectionDir, "two.md"), `${header}SECOND_BODY\n`);
    if (change.orphanHoldsBody) {
        writeFileSync(join(sectionDir, "orphan.md"), `${header}HEAVY_BODY\n`);
    }

    const stops = change.stops ?? ["one.md", "two.md"];
    const stopLines = stops.map((file) =>
        `> **STOP.** Before work, Read \`${root}/skills/demo/sections/${file}\` and execute it`
    );
    const decision = "ORDER_DECISION";
    const lines = ["## Section index", "## Setup"];
    if (!change.decisionAfterStop) {
        lines.push(decision);
    }
    lines.push(stopLines[0] ?? "");
    if (change.gateBeforeLastStop) {
        lines.push("FINAL_GATE");
    }
    lines.push(stopLines[1] ?? "");
    if (change.decisionAfterStop) {
        lines.push(decision);
    }
    if (!change.gateBeforeLastStop) {
        lines.push("FINAL_GATE");
    }
    if (change.leak) {
        lines.push("HEAVY_BODY");
    }
    if (change.extraStop) {
        lines.push(
            `> **STOP.** Before extra work, Read \`${root}/skills/demo/sections/orphan.md\` and execute it`,
        );
    }
    writeFileSync(join(skillDir, "SKILL.md"), `${lines.join("\n")}\n`);
    return root;
}

describe("carve ordering guard rejection", () => {
    test("accepts the valid control fixture", () => {
        expect(checkCarveOrdering(fixture(), guard)).toEqual([]);
    });

    test("requires the nested STOP in its owning section", () => {
        const nested = {...guard, nestedSections: {"one.md": ["two.md"]}};
        const root = fixture({stops: ["one.md"]});
        expect(checkCarveOrdering(root, nested)).toContain("one.md: nested STOP-Read order differs: []");
        appendFileSync(join(root, "skills/demo/sections/one.md"),
            `> **STOP.** Before nested work, Read \`${root}/skills/demo/sections/two.md\` and execute it\n`);
        expect(checkCarveOrdering(root, nested)).toEqual([]);
        expect(checkCarveOrdering(fixture(), nested).some((failure) => failure.includes("STOP-Read order"))).toBe(true);
    });

    test("rejects changed manifest order", () => {
        expect(checkCarveOrdering(fixture({manifest: ["two.md", "one.md"]}), guard)
            .some((failure) => failure.includes("manifest section order"))).toBe(true);
    });

    test("rejects changed STOP order", () => {
        expect(checkCarveOrdering(fixture({stops: ["two.md", "one.md"]}), guard)
            .some((failure) => failure.includes("STOP-Read order"))).toBe(true);
    });

    test("rejects ordering decisions placed after STOP", () => {
        expect(checkCarveOrdering(fixture({decisionAfterStop: true}), guard)
            .some((failure) => failure.includes("mustPrecedeStop"))).toBe(true);
    });

    test("rejects section content leaked into the skeleton", () => {
        expect(checkCarveOrdering(fixture({leak: true}), guard)
            .some((failure) => failure.includes("still in skeleton"))).toBe(true);
    });

    test("rejects the final gate before the last STOP", () => {
        expect(checkCarveOrdering(fixture({gateBeforeLastStop: true}), guard)
            .some((failure) => failure.includes("before last STOP"))).toBe(true);
    });

    test("rejects content present only in an unregistered section", () => {
        expect(checkCarveOrdering(fixture({orphanHoldsBody: true}), guard)
            .some((failure) => failure.includes("absent from union"))).toBe(true);
    });

    test("rejects malformed manifest rows", () => {
        const failures = checkCarveOrdering(fixture({malformedRow: true}), guard);
        expect(failures.some((failure) => failure.includes("malformed file"))).toBe(true);
    });

    test("rejects a STOP that points to an unregistered section", () => {
        expect(checkCarveOrdering(fixture({extraStop: true}), guard)
            .some((failure) =>
                failure.includes("unregistered section") || failure.includes("STOP-Read order")
            )).toBe(true);
    });

    test("rejects section products without a generated marker", () => {
        expect(checkCarveOrdering(fixture({generated: false}), guard)
            .some((failure) => failure.includes("hand-edited"))).toBe(true);
    });
});
