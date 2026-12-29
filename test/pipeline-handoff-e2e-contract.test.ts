/**
 * @fileoverview 验证工程评审从会话转录中识别独立 CASE 的保存、回读和接收
 */
import {describe, expect, test} from "bun:test";
import {engineeringReceivedCase} from "./helpers/artifact-handoff.ts";
import {parseNDJSON} from "./helpers/session-runner.ts";

describe("CASE handoff receipts", () => {
    test("only the exact successful main-session read during Engineering counts", () => {
        const expected = {path: "parax-case://fixture/math-plan-20261125-120000.md", body: "first scenario\nsecond scenario\n"};
        const output = JSON.stringify(expected);
        /**
         * 生成含一个内容块的转录事件
         * @param type 事件类型
         * @param block 内容块
         * @param parent 所属子会话
         */
        const event = (type: string, block: object, parent: string | null = null) =>
            JSON.stringify({type, parent_tool_use_id: parent, message: {content: [block]}});
        /**
         * 生成读写用例的命令调用
         * @param id 调用编号
         * @param op 读写接口
         * @param parent 所属子会话
         */
        const command = (id: string, op: string, parent: string | null = null) =>
            event("assistant", {type: "tool_use", id, name: "Bash", input: {command: `${op}()`}}, parent);
        /**
         * 生成对应调用的工具结果
         * @param id 调用编号
         * @param content 命令输出
         * @param is_error 命令是否失败
         */
        const receipt = (id: string, content: string, is_error = false) =>
            event("user", {type: "tool_result", tool_use_id: id, content, is_error});
        const start = event("assistant", {type: "text", text: "**Phase 2 complete.**"});
        const written = [start, command("save", "savePlanCase"), receipt("save", output)];
        const saved = [...written, command("check", "readPlanCase"), receipt("check", output)];
        const boundary = event("assistant", {type: "text", text: "**Phase 2.5 complete.**"});
        const finish = event("assistant", {type: "text", text: "**Phase 3 complete.**"});
        const read = command("read", "readPlanCase");
        const ok = receipt("read", output);
        expect(engineeringReceivedCase(parseNDJSON([...saved, boundary, read, ok, finish]), expected)).toBe(true);
        const combined = command("combined", "savePlanCase(); readPlanCase");
        expect(engineeringReceivedCase(parseNDJSON([
            start, combined, receipt("combined", `${output}\n${output}`), boundary, read, ok, finish,
        ]), expected)).toBe(true);
        const fileRead = event("assistant", {type: "tool_use", id: "read", name: "Read", input: {file_path: expected.path}});
        const fileOutput = "1\tfirst scenario\n2\tsecond scenario";
        for (const events of [
            [...written, boundary, read, ok, finish],
            [start, command("combined", "readPlanCase(); savePlanCase(); readPlanCase"),
                receipt("combined", `${output}\n${output}\nnull`), boundary, read, ok, finish],
            [start, combined, receipt("combined", output), boundary, read, ok, finish],
            [start, command("combined", "readPlanCase(); savePlanCase"), receipt("combined", `${output}\n${output}`), boundary, read, ok, finish],
            [...saved, boundary, fileRead, receipt("read", fileOutput), finish],
            [...saved, boundary, fileRead, receipt("read", "1\tfirst scenario"), finish],
            [...saved.slice(1), start, boundary, read, ok, finish],
            [...saved, read, ok, boundary, finish], [...saved, boundary, finish, read, ok],
            [boundary, read, ok, finish], [...saved, boundary, read, finish],
            [...saved, boundary, command("read", "readPlanCase", "subagent"), ok, finish],
            [...saved, boundary, read, receipt("read", output, true), finish],
            [...saved, boundary, read, receipt("read", JSON.stringify({...expected, path: "/other.md"})), finish],
            [...saved, boundary, read, receipt("read", JSON.stringify({...expected, body: "first scenario\n"})), finish],
        ]) {
            expect(engineeringReceivedCase(parseNDJSON(events), expected)).toBe(false);
        }
    });
});
