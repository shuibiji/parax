/**
 * @fileoverview parax 安装脚本:将 skills/ 下各技能 symlink 到 ~/.claude/skills/parax-{name}/。
 * 对标 gstack setup 的 link_claude_skill_dirs(),精简化:只做核心 symlink,无 Windows/agents/browser/sections。
 * 用法: bun setup.ts
 */
import { existsSync, readdirSync, readFileSync, symlinkSync, mkdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const SKILLS_DIR = join(import.meta.dirname!, "skills");
const TARGET_ROOT = join(homedir(), ".claude", "skills");
const PREFIX = "parax-";

function main(): void {
  if (!existsSync(SKILLS_DIR)) {
    console.error(`skills/ not found at ${SKILLS_DIR} — run from parax repo root`);
    process.exit(1);
  }

  mkdirSync(TARGET_ROOT, { recursive: true });

  let linked = 0;
  for (const entry of readdirSync(SKILLS_DIR)) {
    const skillDir = join(SKILLS_DIR, entry);
    const skillMd = join(skillDir, "SKILL.md");
    if (!existsSync(skillMd)) { continue; }

    // 读 frontmatter name: 字段,失败回退目录名
    const raw = readFileSync(skillMd, "utf8");
    const m = raw.match(/^name:\s*(.+)$/m);
    const skillName = m ? m[1]!.trim().replace(/\s+/g, "") : entry;

    // 建 ~/.claude/skills/parax-{name}/
    const targetDir = join(TARGET_ROOT, `${PREFIX}${skillName}`);
    mkdirSync(targetDir, { recursive: true });

    // 目标已是旧 symlink → rm 重构
    const targetMd = join(targetDir, "SKILL.md");
    if (existsSync(targetMd)) {
      try { unlinkSync(targetMd); } catch { /* ignore */ }
    }

    symlinkSync(skillMd, targetMd);
    linked++;
  }

  console.log(`parax: linked ${linked} skills into ${TARGET_ROOT}/parax-*/`);
}

if (import.meta.main) {
  main();
}
