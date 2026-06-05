// check.test.ts — scripts/check.ts 的纯逻辑测试(死命令判定)。
// 编排部分(spawn bun test/tsc/build)是 I/O,不在此单测;这里只测可纯化的 deadCommands。
import { describe, expect, test } from "bun:test";
import { deadCommands } from "../scripts/check.ts";

describe("deadCommands", () => {
  test("命令被某个 skill 以 src/bin/<名> 真实调用 → 不算死", () => {
    const bins = ["sf-gate"];
    const skills = ["...run `bun ${CLAUDE_PLUGIN_ROOT}/src/bin/sf-gate.ts implement <doc>`..."];
    expect(deadCommands(bins, skills)).toEqual([]);
  });
  test("没有任何 skill 调用 → 算死命令", () => {
    expect(deadCommands(["sf-orphan"], ["nothing here"])).toEqual(["sf-orphan"]);
  });
  test("只是裸名提及(不带 src/bin/ 路径)→ 仍算死(防被 preamble 提及骗到)", () => {
    expect(deadCommands(["sf-slug"], ["see e.g. sf-slug for details"])).toEqual(["sf-slug"]);
  });
  test("混合:活的剔除,死的保留", () => {
    const bins = ["sf-gate", "sf-orphan"];
    const skills = ["bun .../src/bin/sf-gate.ts review <doc>"];
    expect(deadCommands(bins, skills)).toEqual(["sf-orphan"]);
  });
});
