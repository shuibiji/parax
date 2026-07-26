/**
 * @fileoverview 反面样例：证明分段顺序检查真的会咬住坏骨架，而非只让当前仓库过绿。
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdtempSync, mkdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import type {CarveGuard} from "./helpers/skill-coverage-registry.ts";
import {checkCarveOrdering} from "./helpers/carve-guard-checks.ts";

let roots: string[] = [];
afterEach(() => {
    for (const root of roots) { rmSync(root, {recursive: true, force: true}); }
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

function fixture(change: {
    manifest?: string[];
    stops?: string[];
    decisionAfterStop?: boolean;
    leak?: boolean;
    gateBeforeLastStop?: boolean;
    generated?: boolean;
    /** 正文只留在一个未登记的残留分段里（模板改名后旧产物不会被删） */
    orphanHoldsBody?: boolean;
    /** manifest 里塞一行缺 file 的坏数据 */
    malformedRow?: boolean;
    /** 多一条指向未登记分段的 STOP */
    extraStop?: boolean;
} = {}): string {
    const root = mkdtempSync(join(tmpdir(), "parax-carve-negative-"));
    roots.push(root);
    const skillDir = join(root, "skills", "demo");
    const sectionDir = join(skillDir, "sections");
    mkdirSync(sectionDir, {recursive: true});
    const manifest = change.manifest ?? ["one.md", "two.md"];
    const rows: unknown[] = manifest.map((file) => ({id: file.slice(0, -3), file, title: file, trigger: file}));
    if (change.malformedRow) { rows.push({id: "broken", title: "Broken", trigger: "broken"}); }
    writeFileSync(join(sectionDir, "manifest.json"), JSON.stringify({skill: "demo", sections: rows}));
    const header = change.generated === false ? "" : "<!-- AUTO-GENERATED -->\n";
    writeFileSync(join(sectionDir, "one.md"), change.orphanHoldsBody ? `${header}MOVED_ELSEWHERE\n` : `${header}HEAVY_BODY\n`);
    writeFileSync(join(sectionDir, "two.md"), `${header}SECOND_BODY\n`);
    if (change.orphanHoldsBody) { writeFileSync(join(sectionDir, "orphan.md"), `${header}HEAVY_BODY\n`); }

    const stops = change.stops ?? ["one.md", "two.md"];
    const stopLines = stops.map((file) => `> **STOP.** Before work, Read \`${root}/skills/demo/sections/${file}\` and execute it`);
    const decision = "ORDER_DECISION";
    const lines = ["## Section index", "## Setup"];
    if (!change.decisionAfterStop) { lines.push(decision); }
    lines.push(stopLines[0] ?? "");
    if (change.gateBeforeLastStop) { lines.push("FINAL_GATE"); }
    lines.push(stopLines[1] ?? "");
    if (change.decisionAfterStop) { lines.push(decision); }
    if (!change.gateBeforeLastStop) { lines.push("FINAL_GATE"); }
    if (change.leak) { lines.push("HEAVY_BODY"); }
    if (change.extraStop) {
        lines.push(`> **STOP.** Before extra work, Read \`${root}/skills/demo/sections/orphan.md\` and execute it`);
    }
    writeFileSync(join(skillDir, "SKILL.md"), `${lines.join("\n")}\n`);
    return root;
}

describe("分段守卫会咬", () => {
    test("控制组通过", () => {
        expect(checkCarveOrdering(fixture(), guard)).toEqual([]);
    });

    test("manifest 顺序变化会失败", () => {
        expect(checkCarveOrdering(fixture({manifest: ["two.md", "one.md"]}), guard)
            .some((f) => f.includes("manifest section order"))).toBe(true);
    });

    test("STOP 顺序变化会失败", () => {
        expect(checkCarveOrdering(fixture({stops: ["two.md", "one.md"]}), guard)
            .some((f) => f.includes("STOP-Read order"))).toBe(true);
    });

    test("决定顺序的文字落到 STOP 后会失败", () => {
        expect(checkCarveOrdering(fixture({decisionAfterStop: true}), guard)
            .some((f) => f.includes("mustPrecedeStop"))).toBe(true);
    });

    test("移出的正文漏回骨架会失败", () => {
        expect(checkCarveOrdering(fixture({leak: true}), guard)
            .some((f) => f.includes("still in skeleton"))).toBe(true);
    });

    test("收尾闸落在最后一个 STOP 前会失败", () => {
        expect(checkCarveOrdering(fixture({gateBeforeLastStop: true}), guard)
            .some((f) => f.includes("before last STOP"))).toBe(true);
    });

    test("正文只留在未登记的残留分段里会失败", () => {
        expect(checkCarveOrdering(fixture({orphanHoldsBody: true}), guard)
            .some((f) => f.includes("absent from union"))).toBe(true);
    });

    test("manifest 有坏行会失败，不能静默跳过", () => {
        const failures = checkCarveOrdering(fixture({malformedRow: true}), guard);
        expect(failures.some((f) => f.includes("malformed file"))).toBe(true);
    });

    test("多出一条指向未登记分段的 STOP 会失败", () => {
        expect(checkCarveOrdering(fixture({extraStop: true}), guard)
            .some((f) => f.includes("unregistered section") || f.includes("STOP-Read order"))).toBe(true);
    });

    test("分段产物没有生成标记会失败", () => {
        expect(checkCarveOrdering(fixture({generated: false}), guard)
            .some((f) => f.includes("hand-edited"))).toBe(true);
    });
});
