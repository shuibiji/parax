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
    test("skips spawned and headless sessions", () => {
        expect(OUTPUT).toContain("If `SESSION_KIND` is `spawned` or `headless`, skip this section silently.");
    });

    test("announces a finished upgrade without stopping", () => {
        expect(OUTPUT).toContain("If the preamble output shows `JUST_UPGRADED <from> <to>`");
        expect(OUTPUT).toContain("Do NOT halt\nthe current task.");
    });

    test("points an available upgrade at the upgrade Skill's inline flow", () => {
        expect(OUTPUT).toContain("read `${PARAX_ROOT}/skills/upgrade/SKILL.md` and follow its \"Inline upgrade flow\"");
        expect(readFileSync(join(ROOT, "skills", "upgrade", "SKILL.md.tmpl"), "utf8")).toContain("## Inline upgrade flow");
    });

    test("continues the current task afterwards", () => {
        expect(OUTPUT).toContain("After upgrade prompts, continue with the current task — do NOT halt.");
    });
});
