/**
 * @fileoverview 验证 Default 和 Custom 的宿主感知能力计划
 */

import {describe, expect, test} from "bun:test";

import {
    createSetupCapabilityPlan,
    setupCapabilityChoices,
} from "../lib/setup-plan.ts";

describe("Setup capability plan", () => {
    test("keeps Default Browser on and optional add-ons off", () => {
        expect(createSetupCapabilityPlan(["claude"], "default")).toEqual({
            browser: true,
            codex: false,
            contextMode: false,
        });
        expect(setupCapabilityChoices(["claude"], "default")).toEqual([
            {name: "codex", required: false},
        ]);
    });

    test("hides dual voice for Codex-only and locks it for Claude plus Codex", () => {
        expect(createSetupCapabilityPlan(["codex"], "default")).toEqual({
            browser: true,
            codex: true,
            contextMode: false,
        });
        expect(setupCapabilityChoices(["codex"], "default")).toEqual([]);
        expect(setupCapabilityChoices(["codex"], "custom")).toEqual([
            {name: "browser", required: false},
            {name: "context-mode", required: false},
        ]);
        expect(createSetupCapabilityPlan(["claude", "codex"], "custom", ["browser"])).toEqual({
            browser: true,
            codex: true,
            contextMode: false,
        });
        expect(setupCapabilityChoices(["claude", "codex"], "default")).toContainEqual({
            name: "codex",
            required: true,
        });
        expect(setupCapabilityChoices(["claude", "codex"], "custom")).toContainEqual({
            name: "codex",
            required: true,
        });
    });

    test("lets Custom select every non-host-required capability", () => {
        expect(createSetupCapabilityPlan(
            ["claude"],
            "custom",
            ["browser", "codex", "context-mode"],
        )).toEqual({browser: true, codex: true, contextMode: true});
        expect(createSetupCapabilityPlan(["claude"], "custom", [])).toEqual({
            browser: false,
            codex: false,
            contextMode: false,
        });
    });

    test("rejects capabilities hidden by the selected profile", () => {
        expect(() => createSetupCapabilityPlan(["claude"], "default", ["browser"]))
            .toThrow("not selectable for default installation");
    });
});
