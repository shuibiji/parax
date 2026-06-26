/** 验 scenarios.md(Given/When/Then 三件齐全)。stdout=JSON {ok,errors}。 用法: bun scenario-validate.ts <path> */
import { readFileOrExit } from "../lib/file-io.ts";
import { validateScenarioFile } from "../lib/scenario-checks.ts";
const errors = validateScenarioFile(readFileOrExit(process.argv[2] ?? "", "scenario-validate"));
process.stdout.write(JSON.stringify({ ok: errors.length === 0, errors }));
process.exit(errors.length === 0 ? 0 : 1);
