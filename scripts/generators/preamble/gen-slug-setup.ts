/**
 * @fileoverview 告诉模型:项目标识 $SLUG 已经算好了,后面直接用。
 *
 * 开场白最前面那个 bash 块已经自检过插件、也把项目标识算出来存进 $SLUG 了。
 * 这段就是声明一句"它可用",省得后面每段各算一遍。这个项目在 ~/.parax/ 下的
 * 所有存档路径都长成 ~/.parax/projects/$SLUG/。
 *
 * 注意 $SLUG 只在**同一个 bash 块内**有效——每次 Bash 调用是全新的 shell,
 * 变量不跨调用。所以散文里的内联命令写的是 <slug> 占位符(让模型填真实值),
 * 只有自己先算一遍 slug 的自包含 bash 块才写 "$SLUG"。
 *
 * 消费方(带开场白的 12 个 skill,全都有):
 * - plan
 * - plan-review
 * - plan-eng-review
 * - plan-case
 * - autoplan
 * - implement
 * - review
 * - codex
 * - codegraph
 * - plan-tune
 * - learn
 * - parax-upgrade
 */
export function genSlugSetup(): string {
    return `Preamble bash has verified the plugin and set \`$SLUG\` (project slug).
Use \`$SLUG\` for all per-project store paths: \`~/.parax/projects/$SLUG/\`.`;
}
