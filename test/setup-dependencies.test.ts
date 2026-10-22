/**
 * @fileoverview 验证安装方案、宿主能力选择和命令输出收集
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
        /**
         * 返回下一项单选结果
         * @param options 单选配置
         */
        async select(options) {
            seenSelect.push(options);
            return queue.shift();
        },
        /**
         * 返回下一项多选结果
         * @param options 多选配置
         */
        async multiselect(options) {
            seenMultiselect.push(options);
            return queue.shift();
        },
        /**
         * 返回下一项确认结果
         */
        async confirm() {
            return queue.shift();
        },
        /**
         * 返回下一项文本结果
         */
        async text() {
            return queue.shift();
        },
        /**
         * 忽略测试提示说明
         */
        note() {},
        /**
         * 判断结果是否表示取消
         * @returns 始终为 false
         */
        isCancel() {
            return false;
        },
        /**
         * 拒绝意外的取消流程
         */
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
            {
                browserAvailable: false,
                codexAvailable: false,
                contextModeAvailable: false,
            },
            promptApi([[]], [], seen),
        );
        expect(result).toEqual([]);
        expect(seen[0]?.initialValues).toEqual([]);
        expect(seen[0]?.options.map(({value}) => value)).toEqual(["codex"]);
    });

    test("continues Codex-only Default without an empty capability prompt", async () => {
        const seen: MultiselectOptions[] = [];
        const result = await promptForSetupCapabilities(
            ["codex"],
            "default",
            {
                browserAvailable: true,
                codexAvailable: true,
                contextModeAvailable: false,
            },
            promptApi([], [], seen),
        );
        expect(result).toEqual([]);
        expect(seen).toHaveLength(0);
    });

    test("shows Context Mode only in Custom as an unchecked third-party add-on", async () => {
        const seen: MultiselectOptions[] = [];
        const state = {
            browserAvailable: false,
            codexAvailable: false,
            contextModeAvailable: false,
        };
        await promptForSetupCapabilities(
            ["claude"],
            "custom",
            state,
            promptApi([[]], [], seen),
        );
        expect(seen[0]?.options.map(({value}) => value)).toEqual([
            "browser",
            "codex",
            "context-mode",
        ]);
        expect(seen[0]?.initialValues).not.toContain("context-mode");
        const contextMode = seen[0]?.options.find(({value}) => value === "context-mode");
        expect(contextMode?.hint).toMatch(/third-party/i);
        expect(contextMode?.hint).toMatch(/long tasks/i);
    });

    test("shows required Codex with its installed version for both hosts", async () => {
        const seen: MultiselectOptions[] = [];
        const state = {
            browserAvailable: true,
            codexAvailable: true,
            codexVersion: "codex-cli 0.149.0",
            contextModeAvailable: false,
        };
        await promptForSetupCapabilities(
            ["claude", "codex"],
            "default",
            state,
            promptApi([[]], [], seen),
        );
        const codex = seen[0]?.options.find(({value}) => value === "codex");
        expect(codex).toMatchObject({disabled: true});
        expect(codex?.hint).toContain("codex-cli 0.149.0");
        expect(codex?.hint).toContain("installed");
        expect(codex?.hint).toContain("recommended");
        expect(seen[0]?.initialValues).toContain("codex");
    });

    test("preselects installed optional add-ons without treating an unchecked item as removal", async () => {
        const seen: MultiselectOptions[] = [];
        const result = await promptForSetupCapabilities(
            ["claude"],
            "default",
            {
                browserAvailable: true,
                codexAvailable: true,
                codexVersion: "codex-cli 0.149.0",
                contextModeAvailable: false,
            },
            promptApi([[]], [], seen),
        );
        expect(result).toEqual([]);
        expect(seen[0]?.initialValues).toEqual(["codex"]);
        const codex = seen[0]?.options.find(({value}) => value === "codex");
        expect(codex?.hint).toContain("leave installed");
    });

    test("locks host-required Codex in Custom and preselects available optional capabilities", async () => {
        const seen: MultiselectOptions[] = [];
        const result = await promptForSetupCapabilities(
            ["claude", "codex"],
            "custom",
            {
                browserAvailable: true,
                codexAvailable: true,
                contextModeAvailable: false,
            },
            promptApi([["browser"]], [], seen),
        );
        expect(result).toEqual(["browser"]);
        expect(seen[0]?.initialValues).toEqual(["browser", "codex"]);
        expect(seen[0]?.options).toContainEqual(expect.objectContaining({
            value: "codex",
            disabled: true,
        }));
    });

    test("returns unconfirmed Config changes for the merged Custom preview", async () => {
        let confirmations = 0;
        const api = promptApi([["update_check"], "false"]);
        /**
         * 记录意外的确认提示
         */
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
        /**
         * 记录合并后的预览
         * @param message 预览正文
         */
        api.note = (message) => notes.push(message);
        /**
         * 记录确认提示
         */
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
