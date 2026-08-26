// 层级 gate，成本 free，方法为纯函数宿主与能力矩阵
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
            codegraph: false,
        });
        expect(setupCapabilityChoices(["claude"], "default")).toEqual([
            {name: "codex", required: false},
            {name: "codegraph", required: false},
        ]);
    });

    test("requires one Codex CLI when the Codex host is selected", () => {
        expect(createSetupCapabilityPlan(["codex"], "default")).toEqual({
            browser: true,
            codex: true,
            codegraph: false,
        });
        expect(createSetupCapabilityPlan(["claude", "codex"], "custom", ["browser"])).toEqual({
            browser: true,
            codex: true,
            codegraph: false,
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
            ["browser", "codex", "codegraph"],
        )).toEqual({browser: true, codex: true, codegraph: true});
        expect(createSetupCapabilityPlan(["claude"], "custom", [])).toEqual({
            browser: false,
            codex: false,
            codegraph: false,
        });
    });

    test("rejects capabilities hidden by the selected profile", () => {
        expect(() => createSetupCapabilityPlan(["claude"], "default", ["browser"]))
            .toThrow("not selectable for default installation");
    });
});
