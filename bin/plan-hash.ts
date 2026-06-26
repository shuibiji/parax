/**
 * @fileoverview 算 plan.md 实质指纹(sha256 前 16 位)。stdout=16 位 hex。
 * 排除 REVIEW REPORT 等附录段,评审追加不改变指纹。
 * 用法: bun plan-hash.ts <plan.md 路径>
 */
import { readFileOrExit } from "../lib/file-io.ts";
import { planSubstanceHash } from "../lib/plan-core.ts";

const path = process.argv[2] ?? "";
process.stdout.write(planSubstanceHash(readFileOrExit(path, "plan-hash")));
