/**
 * @fileoverview 常问问题的花名册:给反复出现的提问一个固定编号。
 *
 * 用户想说"这个问题以后别问了",就得先有办法指认是"哪个问题"。每次提问的
 * 文字都可能不一样,拿文字当身份靠不住,所以给它一个稳定编号——这张表就是
 * 编号和问题的对照表。每条写清:编号、哪个 skill 问的、属于哪类(审批 /
 * 澄清 / 选路 / 挑着办 / 反馈)、有哪些选项,以及最要紧的 door_type ——
 * 这题答错了能不能改回来。two-way 是"再选一次就行",one-way 是"做了没法撤"
 * (删库、强推那类)。door_type 是判断"能不能替用户自动答"的第一依据,
 * 查得到就以它为准,查不到才轮到关键词猜(见 one-way-doors.ts)。
 * 现在只登记三条,原则是先少后多:哪个问题真烦到用户了再补进来。
 *
 * 消费方:
 * - one-way-doors.ts —— 拿编号查 door_type
 * - bin/parax-question-preference.ts 和它的拦截钩子 —— 靠编号记住"用户说过
 *   这题别问了"
 * - plan-tune 这个 skill —— 用户回头管理这些偏好时,列的就是这里的条目
 * 不注入任何 skill,是纯代码模块。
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

/**
 * 按编号取登记项;查不到返回 undefined。
 *
 * 必须走 hasOwn:REGISTRY 是普通对象字面量,带着 Object.prototype,
 * 直接下标取值时 "constructor" / "toString" / "valueOf" 这些名字会取到原型上的
 * 函数——真值,但没有 door_type。调用方按"取到了就是登记过"放行,再把缺失的
 * door_type 兜成 two-way,一个从没登记、门型未知的问题就会被自动代答掉。
 * 编号来自问题文本里的标记,这些名字都在标记正则允许的字符集内。
 */
export function getQuestion(id: string): QuestionDef | undefined {
  return Object.hasOwn(REGISTRY, id) ? REGISTRY[id] : undefined;
}
