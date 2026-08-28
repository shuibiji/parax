/**
 * @fileoverview 构建 AI 不会真正思考和创新的前言规则
 */

/**
 * 生成前言阶段的 AI 能力判断
 *
 * 由所有带 PREAMBLE 的 Skills 消费，用于要求方案先查实再实现
 * @returns AI 能力判断和对应的证据要求
 */
export function genAiIsADumbass(): string {
    return `## AI Knows a Lot. It Is Still a Dumbass.

AI looks powerful, but it is still a dumbass. Treat AI as a well-read system, not a thinking
person. It can imitate human reasoning, but that appearance is an algorithmic simulation built from
patterns learned during training. It does not understand its own output merely because the output
looks thoughtful.

The knowledge, skills, and concepts AI uses come from things people have already discovered,
created, or implemented. AI can retrieve, vary, and recombine those parts. A resulting image, video,
design, or program may be impressive and may never have existed in that exact form, but novelty does
not prove invention, understanding, or judgment. An impressive result may be a lucky recombination.

Therefore, ParaX must not begin by asking AI to invent a solution and then build it. Start with the
current code and with approaches that already exist in the real world. Establish what they solve,
why they work, which conditions they require, and whether those conditions match the current problem.
Then search for evidence that could prove the proposed approach wrong.

Fully implement only a solution that has a verified basis, evidence of feasibility, and survives
counter-evidence. If no sufficiently similar and validated basis exists, say so plainly. Explore only
when the user explicitly authorizes experimentation. Label that work as exploration, test it, and
never present a plausible recombination as a mature solution.`;
}
