/**
 * @fileoverview 验证生成入口与分段沿用前言取得的项目标识
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {SKILL_PREAMBLE_TIERS} from "../scripts/gen-skill-docs.ts";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");

/**
 * 列出技能入口、分段及其模板
 * @returns 仓库相对路径
 */
function products(): string[] {
    return [
        ...new Bun.Glob("skills/*/SKILL.md").scanSync({cwd: ROOT}),
        ...new Bun.Glob("skills/*/SKILL.md.tmpl").scanSync({cwd: ROOT}),
        ...new Bun.Glob("skills/*/sections/*.md.tmpl").scanSync({cwd: ROOT}),
        ...new Bun.Glob("skills/*/sections/*.md").scanSync({cwd: ROOT}),
    ].sort();
}

describe("generated commands use the printed project slug", () => {
    const entries = new Set(products()
        .filter((path) => readFileSync(join(ROOT, path), "utf8").includes("$SLUG"))
        .map((path) => `skills/${path.split("/")[1]}/SKILL.md`));
    for (const [name, tier] of Object.entries(SKILL_PREAMBLE_TIERS)) {
        if (tier !== null) {
            entries.add(`skills/${name}/SKILL.md`);
        }
    }

    for (const path of entries) {
        test(path, () => {
            const entry = readFileSync(join(ROOT, path), "utf8");
            if (path === "skills/freeze/SKILL.md") {
                const resolve = entry.indexOf('bun "${PARAX_ROOT}/bin/parax-slug.ts"');
                expect(resolve).toBeGreaterThanOrEqual(0);
                for (const action of ["set", "read"]) {
                    expect(entry.indexOf(`SLUG="$SLUG" bun "\${PARAX_ROOT}/bin/parax-freeze.ts" ${action}`)).toBeGreaterThan(resolve);
                }
                return;
            }
            if (path === "skills/unfreeze/SKILL.md") {
                for (const action of ["clear", "read"]) {
                    expect(entry).toContain(`export SLUG\nbun "\${PARAX_ROOT}/bin/parax-freeze.ts" ${action}`);
                }
                return;
            }
            const startup = entry.indexOf('bun "${PARAX_ROOT}/bin/parax-preamble-start.ts" --host claude');
            expect(startup).toBeGreaterThanOrEqual(0);
            expect(entry.slice(startup)).toMatch(/`\$SLUG`[^.\n]*`SLUG:` line/);
        });
    }
});
