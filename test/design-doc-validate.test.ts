// design-doc 正文校验器纯逻辑测试。
import { describe, expect, test } from "bun:test";
import { validateDesignDoc } from "../bin/sf-design-doc-validate.ts";

const GOOD = `# Design: x
## Problem & Context
p
## Premises
- ✅ a
## Goals & Non-goals
g
## Success Criteria
- SC-1: a
## Constraints
- CN-1: b
## Approaches & Alternatives
a
## Risks & Drawbacks
r
## Dependencies
d
## Open Questions
q
`;

describe("validateDesignDoc", () => {
  test("complete valid doc → no errors", () => {
    expect(validateDesignDoc(GOOD)).toEqual([]);
  });

  test("illegal section name flagged", () => {
    const bad = GOOD + "\n## Bogus Section\nx\n";
    expect(validateDesignDoc(bad).some((e) => e.includes("illegal section name"))).toBe(true);
  });

  test("missing required section flagged", () => {
    const bad = GOOD.replace("## Dependencies\nd\n", "");
    expect(validateDesignDoc(bad).some((e) => e.includes("missing required section"))).toBe(true);
  });

  test("Success Criteria without SC-N flagged", () => {
    const bad = GOOD.replace("- SC-1: a", "- just prose, no id");
    expect(validateDesignDoc(bad).some((e) => e.includes("no valid SC-N"))).toBe(true);
  });

  test("Constraints without CN-N flagged", () => {
    const bad = GOOD.replace("- CN-1: b", "- prose");
    expect(validateDesignDoc(bad).some((e) => e.includes("no valid CN-N"))).toBe(true);
  });
});
