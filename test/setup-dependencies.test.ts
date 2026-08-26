// 层级 gate，成本 free，方法为注入选择结果和捕获子进程输出
/**
 * @fileoverview 验证安装方案、宿主感知能力选择和命令输出收集
 */

import {describe, expect, test} from "bun:test";
import {join} from "node:path";

import {
    confirmSetupPlan,
    promptForConfigChanges,
    promptForSetupCapabilities,
    promptForSetupProfile,
    type MultiselectOptions,
    type PromptApi,
    type SelectOptions,
} from "../lib/interactive-prompts.ts";
import {runSetupCommand} from "../lib/setup-command.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 创建返回固定单选和多选结果的提示接口
 * @param answers 依次返回的提示结果
 * @param seenSelect 收集到的单选提示
 * @param seenMultiselect 收集到的多选提示
 * @returns 可注入的提示接口
 */
function promptApi(
    answers: unknown[],
    seenSelect: SelectOptions[] = [],
    seenMultiselect: MultiselectOptions[] = [],
): PromptApi {
    const queue = [...answers];
    return {
        async select(options) {
            seenSelect.push(options);
            return queue.shift();
        },
        async multiselect(options) {
            seenMultiselect.push(options);
            return queue.shift();
        },
        async confirm() {
            return queue.shift();
        },
        async text() {
            return queue.shift();
        },
        note() {},
        isCancel() {
            return false;
        },
        cancel() {
            throw new Error("cancellation is not expected");
        },
    };
}

describe("Setup profile prompts", () => {
    test("recommends Default before Custom and Cancel", async () => {
        const seen: SelectOptions[] = [];
        expect(await promptForSetupProfile(promptApi(["default"], seen))).toBe("default");
        expect(seen[0]?.initialValue).toBe("default");
        expect(seen[0]?.options.map(({value}) => value)).toEqual([
            "default",
            "custom",
            "cancel",
        ]);
    });

    test("shows only genuine Default add-ons for Claude", async () => {
        const seen: MultiselectOptions[] = [];
        const result = await promptForSetupCapabilities(
            ["claude"],
            "default",
            {browserAvailable: false, codexAvailable: false, codegraphAvailable: false},
            promptApi([[]], [], seen),
        );
        expect(result).toEqual([]);
        expect(seen[0]?.initialValues).toEqual([]);
        expect(seen[0]?.options.map(({value}) => value)).toEqual(["codex", "codegraph"]);
    });

    test("does not repeat Codex as an add-on for a Codex host", async () => {
        const seen: MultiselectOptions[] = [];
        await promptForSetupCapabilities(
            ["claude", "codex"],
            "default",
            {browserAvailable: true, codexAvailable: true, codegraphAvailable: false},
            promptApi([[]], [], seen),
        );
        expect(seen[0]?.options.map(({value}) => value)).toEqual(["codegraph"]);
    });

    test("locks host-required Codex in Custom and preselects available optional capabilities", async () => {
        const seen: MultiselectOptions[] = [];
        const result = await promptForSetupCapabilities(
            ["claude", "codex"],
            "custom",
            {browserAvailable: true, codexAvailable: true, codegraphAvailable: true},
            promptApi([["browser", "codegraph"]], [], seen),
        );
        expect(result).toEqual(["browser", "codegraph"]);
        expect(seen[0]?.initialValues).toEqual(["browser", "codegraph"]);
        expect(seen[0]?.options).toContainEqual(expect.objectContaining({
            value: "codex",
            disabled: true,
        }));
    });

    test("returns unconfirmed Config changes for the merged Custom preview", async () => {
        let confirmations = 0;
        const api = promptApi([["update_check"], "false"]);
        api.confirm = async () => {
            confirmations++;
            return true;
        };
        const changes = await promptForConfigChanges([
            {
                key: "update_check",
                label: "Update checks",
                current: "true",
                defaultValue: "true",
                source: "default",
                values: ["true", "false"],
            },
        ], api, {confirm: false});
        expect(changes).toEqual([{
            key: "update_check",
            label: "Update checks",
            action: "set",
            value: "false",
            previous: "true",
        }]);
        expect(confirmations).toBe(0);
    });

    test("confirms one merged Custom preview", async () => {
        const notes: string[] = [];
        let confirmations = 0;
        const api = promptApi([true]);
        api.note = (message) => notes.push(message);
        api.confirm = async () => {
            confirmations++;
            return true;
        };
        expect(await confirmSetupPlan([
            "Profile: Custom installation",
            "Browser automation",
            "Update checks: On → Off",
        ], api)).toBe(true);
        expect(notes).toHaveLength(1);
        expect(notes[0]).toContain("Update checks: On → Off");
        expect(confirmations).toBe(1);
    });
});

describe("Setup command output", () => {
    test("captures verbose output for failure diagnostics", async () => {
        const result = await runSetupCommand(
            process.execPath,
            ["-e", "console.log('download url'); console.error('missing library'); process.exit(7)"],
            {cwd: ROOT, timeoutMs: 10_000},
        );

        expect(result.ok).toBe(false);
        expect(result.exitCode).toBe(7);
        expect(result.stdout).toContain("download url");
        expect(result.stderr).toContain("missing library");
    });
});
