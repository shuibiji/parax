// sf-header-set.ts — Phase 2:往 design doc 的 YAML frontmatter 写入字段。
// 用法:bun sf-header-set.ts <field> <docPath> <value>
//   field ∈ status | artifacts(JSON) | verdicts(JSON)
//   status value 必须 ∈ STATUS_VALUES 闭集。
// 消费方契约:exit 0 = 写入成功;exit 1 = 非法字段/值;exit 2 = 路径读不了。
import { readFileSync, writeFileSync } from "node:fs";
import { upsertYamlHeader, STATUS_VALUES } from "../lib/contracts.ts";

function main(): void {
  const field = process.argv[2] ?? "";
  const docPath = process.argv[3] ?? "";
  const value = process.argv[4] ?? "";

  let doc: string;
  try { doc = readFileSync(docPath, "utf8"); } catch {
    process.stderr.write(`sf-header-set: cannot read "${docPath}"\n`);
    process.exit(2);
  }

  // 按字段类型组装 patch
  let patch: Record<string, unknown> = {};
  switch (field) {
    case "status": {
      if (!(STATUS_VALUES as readonly string[]).includes(value)) {
        process.stderr.write(`sf-header-set: illegal status "${value}" (allowed: ${STATUS_VALUES.join("|")})\n`);
        process.exit(1);
      }
      patch = { status: value };
      break;
    }
    case "artifacts":
    case "verdicts": {
      try {
        patch = { [field]: JSON.parse(value) };
      } catch {
        process.stderr.write(`sf-header-set: invalid JSON for field "${field}"\n`);
        process.exit(1);
      }
      break;
    }
    default:
      process.stderr.write(`sf-header-set: unknown field "${field}" (status|artifacts|verdicts)\n`);
      process.exit(1);
  }

  const updated = upsertYamlHeader(doc, patch as any);
  writeFileSync(docPath, updated, "utf8");
  process.exit(0);
}

if (import.meta.main) {main();}
