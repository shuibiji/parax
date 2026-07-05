/**
 * Question Registry — parax AUQ question catalog.
 * Each entry maps a stable question_id to metadata for plan-tune.
 * Start minimal; add entries as users encounter recurring questions.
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
