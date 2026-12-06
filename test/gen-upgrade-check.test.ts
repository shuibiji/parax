/**
 * @fileoverview 验证升级提醒的跳过、告知和内联升级流程
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {genUpgradeCheck} from "../scripts/resolvers/preamble/gen-upgrade-check.ts";

const ROOT = join(import.meta.dir, "..");
const OUTPUT = genUpgradeCheck("${PARAX_ROOT}");

describe("genUpgradeCheck", () => {
    test("skips spawned sessions", () => {
        expect(OUTPUT).toContain("If `SESSION_KIND` is `spawned`, skip this section silently.");
        expect(OUTPUT).not.toContain("headless");
    });

    test("announces a finished upgrade without stopping", () => {
        expect(OUTPUT.replace(/\s+/g, " ")).toContain("If the preamble output shows `JUST_UPGRADED <from> <to>`: tell the user in their current language that ParaX is now running v{to} and was just updated. Keep the version value unchanged. Do NOT halt the current task.");
    });

    test("points an available upgrade at the upgrade Skill's inline flow", () => {
        expect(OUTPUT).toContain("If the preamble output shows `UPGRADE_AVAILABLE <old> <new>`: read and follow the \"Inline upgrade flow\" section in `${PARAX_ROOT}/skills/upgrade/SKILL.md`.");
        expect(genUpgradeCheck("/fixture/runtime")).toContain('"Inline upgrade flow" section in `/fixture/runtime/skills/upgrade/SKILL.md`.');
        expect(genUpgradeCheck("/fixture/runtime")).not.toContain("${PARAX_ROOT}");
        expect(OUTPUT.indexOf("JUST_UPGRADED")).toBeLessThan(OUTPUT.indexOf("UPGRADE_AVAILABLE"));
        expect(readFileSync(join(ROOT, "skills", "upgrade", "SKILL.md.tmpl"), "utf8")).toContain("## Inline upgrade flow");
    });

    test("returns to the current task according to the inline flow result", () => {
        expect(OUTPUT).toContain("When the inline flow finishes, return to the current task and continue according to its result.");
    });
});
