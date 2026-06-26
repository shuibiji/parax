/** 算前提/红线 vs 场景覆盖(JSON)。 用法: bun scenario-coverage.ts <plan.md> <scenarios.md> */
import { existsSync, readFileSync } from "node:fs";
import { computeCoverage } from "../lib/scenario-checks.ts";
import { expandTilde } from "../lib/files.ts";
const planPath = process.argv[2] ?? ""; const scnPath = process.argv[3] ?? "";
if (!planPath || !scnPath) { process.stderr.write("scenario-coverage: usage: scenario-coverage.ts <plan.md> <scenarios.md>\n"); process.exit(1); }
const planReal = expandTilde(planPath); const scnReal = expandTilde(scnPath);
if (!existsSync(planReal) || !existsSync(scnReal)) { process.stderr.write("scenario-coverage: file not found\n"); process.exit(1); }
process.stdout.write(JSON.stringify(computeCoverage(readFileSync(planReal,"utf8"), readFileSync(scnReal,"utf8"))));
