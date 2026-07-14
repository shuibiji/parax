/**
 * @fileoverview 常问问题的花名册:给反复出现的提问一个固定编号。
 *
 * 用户被同一个问题问烦了,想说"这个以后别问了"——那就得先有办法指认
 * "哪个问题"。每次提问的文字都可能不一样,所以不能拿文字当身份,得给它一个
 * 稳定的编号。这张表就是编号和问题的对照表。
 *
 * 每条记录写清:编号、哪个 skill 问的、属于哪类(要审批 / 要澄清 / 要选路 /
 * 挑着办 / 要反馈)、**是不是一扇单向门**(做了就回不了头),以及有哪些选项。
 *
 * 单向门这个字段是承重的:它是判断"这个决定能不能撤回"的第一依据,
 * 只有查不到编号时才轮到关键词猜(见 one-way-doors.ts)。
 *
 * 谁在用:
 * - one-way-doors.ts —— 拿编号查这里的单向门标记
 * - 提问偏好那套(bin/parax-question-preference.ts + 拦截钩子)—— 靠编号
 *   记住"用户说过这个别问了"
 * - plan-tune 这个 skill —— 用户回头管理这些偏好时,列的就是这里的条目
 *
 * 现在只登记了三条。原则是先少后多:等哪个问题真的反复烦到用户了,再补进来。
 */

export type QuestionCategory = 'approval' | 'clarification' | 'routing' | 'cherry-pick' | 'feedback-loop';
export type DoorType = 'one-way' | 'two-way';

export interface QuestionDef {
  id: string;
  skill: string;
  category: QuestionCategory;
  door_type: DoorType;
  options?: string[];
  description: string;
}

const REGISTRY: Record<string, QuestionDef> = {
  // plan — premises confirmation
  'plan-premises-confirm': {
    id: 'plan-premises-confirm',
    skill: 'plan',
    category: 'approval',
    door_type: 'two-way',
    options: ['accept', 'revise', 'reject'],
    description: 'Premises confirmed — proceed, revise, or reject?',
  },
  // autoplan — continue after review
  'autoplan-continue': {
    id: 'autoplan-continue',
    skill: 'autoplan',
    category: 'routing',
    door_type: 'two-way',
    options: ['continue', 'stop', 'revise'],
    description: 'Review complete — continue to next phase, stop, or revise?',
  },
  // implement — branch mismatch
  'implement-branch-mismatch': {
    id: 'implement-branch-mismatch',
    skill: 'implement',
    category: 'routing',
    door_type: 'two-way',
    options: ['switch', 'continue-here'],
    description: 'Plan is keyed to a different branch — switch or build here?',
  },
};

export function getQuestion(id: string): QuestionDef | undefined {
  return REGISTRY[id];
}
