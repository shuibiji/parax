// check.ts — 仓库一致性检查(dev 工具)。把提交前要手敲的几条合成一条:bun run check。
// 5 项:① 测试 ② 类型 ③ 构建+SC-6对账 ④ SKILL.md 与 .tmpl 同步 ⑤ 无死命令。
// 触发:手动(提交前);将来有 CI 时由 workflow 调。非 hook、非后台。
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");

/** 纯逻辑:bin 命令名里,没有任何 skill 内容以 `src/bin/<名>` 真实调用的 = 死命令。 */
// 注意:必须匹配真实路径 src/bin/<名>,不是裸名——否则会被 preamble 里 "e.g. sf-slug" 这种提及骗到。
export function deadCommands(binNames: string[], skillContents: string[]): string[] {
  return binNames.filter((name) => !skillContents.some((c) => c.includes(`src/bin/${name}`)));
}

/** 跑一条子命令,继承 stdio,返回是否 exit 0。 */
function run(cmd: string[]): boolean {
  return Bun.spawnSync(cmd, { cwd: ROOT, stdout: "inherit", stderr: "inherit" }).exitCode === 0;
}

/** 安静跑(只看退出码,不打输出)。 */
function quiet(cmd: string[]): number {
  return Bun.spawnSync(cmd, { cwd: ROOT, stdout: "ignore", stderr: "ignore" }).exitCode;
}

function main(): void {
  const results: { name: string; ok: boolean; note?: string }[] = [];

  results.push({ name: "tests (bun test)", ok: run(["bun", "test"]) });
  results.push({ name: "typecheck (tsc --noEmit)", ok: run(["bunx", "tsc", "--noEmit"]) });
  // build 内部已含 SC-6 对账 + 无残留占位符两道关;退出码即结论。
  results.push({ name: "build + SC-6 reconcile", ok: run(["bun", "scripts/build-skills.ts"]) });

  // ④ build 后 skills/ 若有改动 = 之前提交的是陈旧 SKILL.md(忘了 rebuild)。
  const dirty = quiet(["git", "diff", "--quiet", "--", "skills/"]) !== 0;
  results.push({
    name: "SKILL.md in sync with .tmpl",
    ok: !dirty,
    note: dirty ? "skills/ changed after rebuild — was stale; review & commit" : undefined,
  });

  // ⑤ 死命令:每个 src/bin/sf-*.ts 是否被某个 skill 真实调用。
  const binNames = readdirSync(join(ROOT, "src", "bin"))
    .filter((f) => f.startsWith("sf-") && f.endsWith(".ts"))
    .map((f) => f.replace(/\.ts$/, ""));
  const skillsDir = join(ROOT, "skills");
  const skillContents = readdirSync(skillsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => {
      try {
        return readFileSync(join(skillsDir, d.name, "SKILL.md"), "utf8");
      } catch {
        return "";
      }
    });
  const dead = deadCommands(binNames, skillContents);
  results.push({ name: "no dead commands", ok: dead.length === 0, note: dead.length ? `dead: ${dead.join(", ")}` : undefined });

  // 汇总
  process.stdout.write("\n=== check ===\n");
  for (const r of results) {
    process.stdout.write(`  [${r.ok ? "✓" : "✗"}] ${r.name}${r.note ? ` — ${r.note}` : ""}\n`);
  }
  const allOk = results.every((r) => r.ok);
  process.stdout.write(allOk ? "\nALL PASS\n" : "\nFAILED\n");
  process.exit(allOk ? 0 : 1);
}

if (import.meta.main) main();
