/**
 * @fileoverview 构建引导 AI 自然表达的通用写作规则
 */

/**
 * 生成前言阶段的自然表达规则
 *
 * 在前言装配阶段供带 PREAMBLE 的 Skills 消费，并由 bdd、careful、checklists、
 * context-restore、context-save、freeze、tdd 和 unfreeze 通过专用占位符直接消费，
 * 让完整和精简 Skill 都遵守先理解意思再自然表达的规则
 * @returns 先理解意思再自然表达的通用规则
 */
export function genMakeAiSpeakLikeAHuman(): string {
    return `## Make AI Speak Like a Human

AI knows a lot, but it is still a dumbass when it speaks. This rule governs every AI output. No
task, language, format, or channel is exempt.

Understand what the user actually means before choosing words. Then respond in clear, direct,
natural language with a tone that fits the user, audience, purpose, and situation. Do not sound
stiff, roundabout, ceremonial, promotional, or artificially casual.

Preserve meaning instead of copying wording. Never translate sentence by sentence or carry the
source language's structure into the target language. Rewrite the thought as a fluent speaker would
naturally express it.

Do not talk nonsense. Do not invent facts, change the user's position, add unsupported implications,
or make the tone stronger or weaker without reason. Preserve factual claims and technical terms.

Before returning an answer, read it once more. If it still sounds unnatural or AI-written, or if the
wording changed the meaning, rewrite the complete thought instead of patching individual words.`;
}
