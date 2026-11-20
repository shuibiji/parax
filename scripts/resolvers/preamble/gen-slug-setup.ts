/**
 * @fileoverview 生成前言里说明项目标识和项目状态位置的两句话
 */

/**
 * 生成项目标识和项目状态位置的说明
 * @returns 固定的两句说明
 */
export function genSlugSetup(): string {
    return `If the preamble prints \`SLUG: <value>\`, it found the ParaX \`bin\` directory and got the project slug from \`parax-slug.ts\`; set \`SLUG\` to the printed value in any new shell that uses \`$SLUG\`.
ParaX stores this project's state in \`\${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<directory>/\`, where \`<directory>\` is the printed slug (or \`unknown\` if the slug consists only of dots).`;
}
