/**
 * @fileoverview 所有分段 skill 的静态顺序门。manifest、骨架和分段产物必须一起移动。
 */
import {describe, test, expect} from "bun:test";
import {join} from "node:path";
import {CARVE_GUARDS} from "./helpers/skill-coverage-registry.ts";
import {checkCarveCompleteness, checkCarveOrdering, checkSectionOrphans} from "./helpers/carve-guard-checks.ts";

const ROOT = join(import.meta.dir, "..");

describe("分段守卫完整性", () => {
    test("盘上分段 skill 与唯一登记表双向一致", () => {
        expect(checkCarveCompleteness(ROOT)).toEqual([]);
    });

    test("没有生成孤儿:每个 sections/X.md 都有 X.md.tmpl 来源", () => {
        // 构建器只写不删(scripts/gen-skill-docs.ts)。模板改名或删掉后,上一次渲染的
        // .md 会原地留下 —— 不再被任何模板维护,却仍像一份正常分段躺在目录里。
        // 与 checkCarveOrdering 的 "section file missing" 是反方向:那条查
        // "登记了盘上没有",这条查"盘上有却没有来源"。
        expect(checkSectionOrphans(ROOT)).toEqual([]);
    });
});

describe("分段执行顺序", () => {
    for (const guard of Object.values(CARVE_GUARDS)) {
        test(`${guard.skill}:STOP 顺序、前置步骤、移出正文与收尾闸`, () => {
            expect(checkCarveOrdering(ROOT, guard)).toEqual([]);
        });
    }
});
