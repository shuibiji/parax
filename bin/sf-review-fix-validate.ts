// sf-review-fix-validate.ts — 校验 review→implement 整改任务的字段契约(门禁式)。
// 用法:bun sf-review-fix-validate.ts <taskJsonPath>
// 消费方契约:stdout = {valid, errors[]} JSON;不合契约 → exit 1,合法 → exit 0;路径/JSON 读不了 → exit 2。
import { readFileOrExit } from "../lib/file-helpers.ts";
import { validateReviewFixTask } from "../lib/review-fix.ts";

function main(): void {
  const text = readFileOrExit(process.argv[2] ?? "", "sf-review-fix-validate");
  let obj: unknown;
  try {
    obj = JSON.parse(text);
  } catch {
    process.stderr.write("sf-review-fix-validate: invalid JSON\n");
    process.exit(2);
  }
  const result = validateReviewFixTask(obj);
  process.stdout.write(JSON.stringify(result));
  process.exit(result.valid ? 0 : 1);
}

if (import.meta.main) {main();}
