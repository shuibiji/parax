// scenario 校验纯逻辑测试:块拆分 + Given/When/Then 三件套。
// (场景即验收标准本身,不再回链任何编号声明;门禁推演见 test/gate-convergence.test.ts。)
import { describe, expect, test } from "bun:test";
import { extractScenarios, validateScenario } from "../bin/sf-scenarios-validate.ts";

describe("scenario 块拆分 + 结构校验", () => {
  const text = `### S1 title
Given a
When b
Then c

### S2 title
Given d
Then e
`;
  test("extractScenarios → 按 ### 标题拆出 2 块", () => {
    const b = extractScenarios(text);
    expect(b).toHaveLength(2);
    expect(b[0]!.title).toBe("S1 title");
    expect(b[1]!.title).toBe("S2 title");
  });
  test("validateScenario:三件齐全通过;缺 When 报错", () => {
    const b = extractScenarios(text);
    expect(validateScenario(b[0]!).ok).toBe(true);
    expect(validateScenario(b[1]!).ok).toBe(false); // S2 缺 When
    expect(validateScenario(b[1]!).errors.join()).toContain("missing When");
  });
  test("空文件 → 0 块(无场景不算结构错,由调用方决策)", () => {
    expect(extractScenarios("")).toHaveLength(0);
  });
});
