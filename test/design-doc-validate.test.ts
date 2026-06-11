// design-doc 校验器纯逻辑测试:冻结模板 = 合法头 + plan 专属 8 段(无下游回填段)。
import { describe, expect, test } from "bun:test";
import { validateDesignDoc } from "../bin/sf-design-doc-validate.ts";
import { SECTION_SET } from "../lib/sections.ts";

const GOOD = `---
type: feature
track: code
---
# Design: x
## Problem & Direction
p
## Premises
- ✅ a
## Constraints
- 不考虑历史兼容
## Approaches & Alternatives
a
## Risks & Drawbacks
r
## Dependencies
d
## Open Questions
q
`;

describe("validateDesignDoc（冻结模板）", () => {
  test("合法文档 → 无错(Existing Architecture 可缺,仅 change/refactor 用)", () => {
    expect(validateDesignDoc(GOOD)).toEqual([]);
  });

  test("SECTION_SET 只含 plan 产出的 8 段,无任何下游回填段", () => {
    expect([...SECTION_SET].sort()).toEqual([
      "## Approaches & Alternatives",
      "## Constraints",
      "## Dependencies",
      "## Existing Architecture",
      "## Open Questions",
      "## Premises",
      "## Problem & Direction",
      "## Risks & Drawbacks",
    ]);
  });

  test("缺头或坏头 → 报错(冻结头是必填的)", () => {
    const noHeader = GOOD.replace(/^---\ntype: feature\ntrack: code\n---\n/, "");
    expect(validateDesignDoc(noHeader).some((e) => e.includes("header"))).toBe(true);
    const badType = GOOD.replace("type: feature", "type: epic");
    expect(validateDesignDoc(badType).some((e) => e.includes("header"))).toBe(true);
  });

  test("非法段名(含旧模板的回填段)→ 报错", () => {
    expect(validateDesignDoc(GOOD + "\n## Bogus Section\nx\n").some((e) => e.includes("illegal section name"))).toBe(true);
    expect(validateDesignDoc(GOOD + "\n## Implementation Notes\nx\n").some((e) => e.includes("illegal section name"))).toBe(true);
    expect(validateDesignDoc(GOOD + "\n## Success Criteria\nx\n").some((e) => e.includes("illegal section name"))).toBe(true);
  });

  test("缺必备段 → 报错", () => {
    const bad = GOOD.replace("## Dependencies\nd\n", "");
    expect(validateDesignDoc(bad).some((e) => e.includes("missing required section"))).toBe(true);
  });
});
