// sf-header-set.ts — 往 design doc 的 YAML frontmatter 写入字段。
// 用法:bun sf-header-set.ts <field> <docPath> <value>
//   field ∈ status | type | track | supersedes | sourceMode | artifacts(JSON) | verdicts(JSON) | sc(JSON) | cn(JSON)
//   status value 必须 ∈ STATUS_VALUES 闭集;type/sourceMode 也必须属于各自闭集。
// 消费方契约:exit 0 = 写入成功;exit 1 = 非法字段/值;exit 2 = 路径读不了。
import { readFileSync, writeFileSync } from "node:fs";
import { upsertYamlHeader, STATUS_VALUES, DESIGN_TYPES, TRACK_VALUES, SOURCE_MODES } from "../lib/design-header.ts";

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
    case "type": {
      if (!(DESIGN_TYPES as readonly string[]).includes(value)) {
        process.stderr.write(`sf-header-set: illegal type "${value}" (allowed: ${DESIGN_TYPES.join("|")})\n`);
        process.exit(1);
      }
      patch = { type: value };
      break;
    }
    case "track": {
      if (!(TRACK_VALUES as readonly string[]).includes(value)) {
        process.stderr.write(`sf-header-set: illegal track "${value}" (allowed: ${TRACK_VALUES.join("|")})\n`);
        process.exit(1);
      }
      patch = { track: value };
      break;
    }
    case "sourceMode": {
      if (!(SOURCE_MODES as readonly string[]).includes(value)) {
        process.stderr.write(`sf-header-set: illegal sourceMode "${value}" (allowed: ${SOURCE_MODES.join("|")})\n`);
        process.exit(1);
      }
      patch = { sourceMode: value };
      break;
    }
    case "supersedes": {
      patch = { supersedes: value };
      break;
    }
    case "artifacts":
    case "verdicts":
    case "sc":
    case "cn": {
      try {
        patch = { [field]: JSON.parse(value) };
      } catch {
        process.stderr.write(`sf-header-set: invalid JSON for field "${field}"\n`);
        process.exit(1);
      }
      break;
    }
    default:
      process.stderr.write(`sf-header-set: unknown field "${field}" (status|type|track|supersedes|sourceMode|artifacts|verdicts|sc|cn)\n`);
      process.exit(1);
  }

  let updated: string;
  try {
    updated = upsertYamlHeader(doc, patch as any);
  } catch (e) {
    // upsertYamlHeader 会在"已有 frontmatter 却解析失败"等情况抛 RangeError;干净退出而非裸栈
    process.stderr.write(`sf-header-set: ${(e as Error).message}\n`);
    process.exit(1);
  }
  try {
    writeFileSync(docPath, updated, "utf8");
  } catch {
    process.stderr.write(`sf-header-set: cannot write "${docPath}"\n`);
    process.exit(2);
  }
  process.exit(0);
}

if (import.meta.main) {main();}
