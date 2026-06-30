/**
 * @fileoverview preamble 段:插件 + slug 就绪声明(TIER1 全员底座)。
 * bash 块已运行过自检和 slug 解析,这里只声明 $SLUG 可用,
 * 后续段引用 $SLUG 即可,无需重复计算。
 */
export function genSlugSetup(): string {
    return `Preamble bash has verified the plugin and set \`$SLUG\` (project slug).
Use \`$SLUG\` for all per-project store paths: \`~/.parax/projects/$SLUG/\`.`;
}
