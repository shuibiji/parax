// design-tasks 校验器纯逻辑测试。
import { describe, expect, test } from "bun:test";
import { validateDesignTasks } from "../bin/sf-design-tasks-validate.ts";

describe("validateDesignTasks", () => {
  test("valid rows → no errors", () => {
    const rows = [
      { id: "I1", title: "delete web", design_doc: null },
      { id: "I2", title: "migrate jdbc", design_doc: "wjq-main-design-docs-20260610.md" },
    ];
    expect(validateDesignTasks(rows, [])).toEqual([]);
  });

  test("malformed JSON lines surface as errors", () => {
    expect(validateDesignTasks([], ["line 2: malformed JSON, skipped"]).length).toBe(1);
  });

  test("missing/empty id, title; bad design_doc each flagged", () => {
    const rows = [
      { id: "", title: "x", design_doc: null },           // bad id
      { id: "I2", title: "  ", design_doc: null },          // bad title
      { id: "I3", title: "ok", design_doc: "" },            // bad design_doc (empty string)
    ];
    expect(validateDesignTasks(rows, []).length).toBe(3);
  });

  test("duplicate id flagged", () => {
    const rows = [
      { id: "I1", title: "a", design_doc: null },
      { id: "I1", title: "b", design_doc: null },
    ];
    expect(validateDesignTasks(rows, []).some((e) => e.includes("duplicate id"))).toBe(true);
  });

  test("non-object row flagged", () => {
    expect(validateDesignTasks(["nope"], []).some((e) => e.includes("not an object"))).toBe(true);
  });
});
