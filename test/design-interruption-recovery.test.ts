/**
 * @fileoverview 验证设计产物从中断状态恢复到完整元数据
 */
import {writePlanning} from "../lib/artifacts/plan-artifact";
import {afterEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdtempSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    listFinalizedDesigns,
    prepareFinalizedDesign,
    readFinalizedDesign,
    writeFinalizedDesign,
} from "../lib/design/design-finalized.ts";

const roots: string[] = [];
/**
 * 创建并登记隔离状态根
 * @returns 状态根路径
 */
function root(): string {
    const value = mkdtempSync(join(tmpdir(), "parax-design-recovery-"));
    roots.push(value);
    return value;
}

afterEach(() => {
    for (const value of roots.splice(0)) {
        rmSync(value, {recursive: true, force: true});
    }
});

describe("Design artifact interruption recovery", () => {
    test("rebuilds finalized metadata when an output file survived alone", () => {
        const stateRoot = root();
        const designDir = prepareFinalizedDesign(stateRoot, "owner-repo", "dashboard");
        const staged = join(stateRoot, "prototype.html");
        const input = {source_mockup: null, source_plan: null, mode: "freeform",
            pretext_tier: "Simple layout", framework: "vanilla", iterations: 0, screen: "dashboard"};
        writeFileSync(staged, "<!doctype html><title>Dashboard</title>\n");
        const first = writeFinalizedDesign({designDir, input, stagedPath: staged, branch: "main"});
        writePlanning(stateRoot, "owner-repo", (db, project) => {
            db.run("DELETE FROM parax_designs WHERE project_id = ?", [project]);
        });
        expect(existsSync(first.metadata.html_file)).toBe(true);
        expect(() => readFinalizedDesign(designDir)).toThrow();
        expect(listFinalizedDesigns(stateRoot, "owner-repo")).toEqual([]);

        const recovered = writeFinalizedDesign({designDir, input, stagedPath: staged, branch: "main"});
        expect(readFinalizedDesign(designDir)).toEqual(recovered);
        expect(listFinalizedDesigns(stateRoot, "owner-repo")).toEqual([{designDir, metadata: recovered.metadata, mtimeMs: statSync(recovered.metadata.html_file).mtimeMs}]);
    });

});
