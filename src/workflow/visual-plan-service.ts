// ─── Visual Plan Service ─────────────────────────────────────────────────────
// Singleton EventEmitter service: generate / get / list / comment / approve /
// requestChanges. Mirrors the GoalDecomposer pattern (goal-decomposer.ts).

import { EventEmitter } from 'events';
import { createLogger } from '../utils/logger';
import { visualPlanStore } from '../state/visual-plan-store';
import type {
  VisualPlan,
  VisualPlanGenerateRequest,
  VisualPlanHooks,
  PlanTask,
} from '../types/visual-plan';

const logger = createLogger('visual-plan-service');

// ── Helpers ──────────────────────────────────────────────────────────────────

function generateId(): string {
  return `plan-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function now(): number {
  return Date.now();
}

// ── Service ──────────────────────────────────────────────────────────────────

export class VisualPlanService extends EventEmitter {
  private hooks: VisualPlanHooks | null = null;

  setHooks(hooks: VisualPlanHooks): void {
    this.hooks = hooks;
  }

  /** Generate a new VisualPlan by calling the AI provider. */
  async generate(request: VisualPlanGenerateRequest): Promise<string> {
    if (!this.hooks) throw new Error('VisualPlan hooks not set');

    const id = generateId();
    const plan: VisualPlan = {
      id,
      title: request.goal.slice(0, 80),
      goal: request.goal,
      status: 'generating',
      createdAt: now(),
      updatedAt: now(),
      sourceArtifactId: request.sourceArtifactId,
      sections: [],
      comments: [],
      hostPid: process.pid,
    };

    // Persist in generating state so the webview can show a spinner
    await visualPlanStore.save(plan);
    logger.info('VisualPlan generation started', { id, goalLength: request.goal.length });

    try {
      const generated = await this.hooks.generate(request);
      // Merge generated fields into the stub plan
      plan.title = generated.title || plan.title;
      plan.sections = generated.sections || [];
      plan.targets = generated.targets;
      plan.status = 'pending';
      plan.updatedAt = now();
      await visualPlanStore.save(plan);

      this.emit('ready', plan);
      logger.info('VisualPlan generated', { id, sections: plan.sections.length });
    } catch (err) {
      plan.status = 'failed';
      plan.updatedAt = now();
      await visualPlanStore.save(plan);
      this.emit('failed', plan, String(err));
      logger.warn('VisualPlan generation failed', { id, error: String(err) });
    }

    return id;
  }

  /**
   * Create + persist a 'generating' stub WITHOUT calling the AI hook. Used by
   * the terminal-agent "Plan" path: an external agent (Claude Code / OMP / …)
   * writes the finished plan file, which the store's watcher ingests. Returns
   * the stub so the caller knows the id + file path to instruct the agent with.
   */
  async createPendingPlan(request: VisualPlanGenerateRequest): Promise<VisualPlan> {
    const plan: VisualPlan = {
      id: generateId(),
      title: request.goal.slice(0, 80) || 'New plan',
      goal: request.goal,
      status: 'generating',
      createdAt: now(),
      updatedAt: now(),
      sourceArtifactId: request.sourceArtifactId,
      sections: [],
      comments: [],
      // Its agent lives and dies with this window (see settleAbandonedPlan).
      hostPid: process.pid,
    };
    await visualPlanStore.save(plan);
    logger.info('VisualPlan pending stub created for terminal generation', { id: plan.id });
    return plan;
  }

  /**
   * Fill a 'generating' stub with a plan from the selected model (headless,
   * through the generation hook), for a board whose agent is that model.
   * Ends as 'gone' when the stub was deleted or retried meanwhile: nothing is
   * saved then. Never throws.
   */
  async fillPendingPlan(
    planId: string,
    request: VisualPlanGenerateRequest,
    token: import('vscode').CancellationToken,
  ): Promise<{ kind: 'written' } | { kind: 'gone' } | { kind: 'failed'; error: string }> {
    if (!this.hooks) return { kind: 'failed', error: 'Visual Plans are not ready yet; try again in a moment.' };
    try {
      const generated = await this.hooks.generate(request, token);
      const current = visualPlanStore.get(planId);
      if (token.isCancellationRequested || !current || current.status !== 'generating') return { kind: 'gone' };
      await visualPlanStore.save({
        ...current,
        title: generated.title || current.title,
        sections: generated.sections || [],
        targets: generated.targets,
        status: 'pending',
        updatedAt: now(),
      });
      logger.info('VisualPlan written by the selected model', { id: planId, sections: generated.sections?.length ?? 0 });
      return { kind: 'written' };
    } catch (err) {
      if (token.isCancellationRequested) return { kind: 'gone' };
      return { kind: 'failed', error: err instanceof Error ? err.message : String(err) };
    }
  }

  get(id: string): VisualPlan | undefined {
    return visualPlanStore.get(id);
  }

  list(): VisualPlan[] {
    return visualPlanStore.list();
  }

  /** Add a comment to a plan section. */
  async addComment(
    planId: string,
    sectionId: string,
    body: string,
    author?: string
  ): Promise<VisualPlan> {
    const plan = visualPlanStore.get(planId);
    if (!plan) throw new Error(`Plan not found: ${planId}`);

    const comment = {
      id: `comment-${now()}-${Math.random().toString(36).slice(2, 6)}`,
      sectionId,
      body,
      author,
      createdAt: now(),
    };
    plan.comments.push(comment);
    plan.updatedAt = now();
    await visualPlanStore.save(plan);
    logger.info('Comment added to plan', { planId, sectionId });
    return plan;
  }

  /** Answer an open question in the plan's openQuestions section. */
  async answerQuestion(
    planId: string,
    questionId: string,
    answer: string
  ): Promise<VisualPlan> {
    const plan = visualPlanStore.get(planId);
    if (!plan) throw new Error(`Plan not found: ${planId}`);

    const questionsSection = plan.sections.find(
      (s): s is { id: string; kind: 'openQuestions'; questions: { id: string; question: string; status?: 'open' | 'answered' | 'blocked'; answer?: string }[] } =>
        s.kind === 'openQuestions'
    );
    if (!questionsSection) {
      throw new Error(`Plan ${planId} has no openQuestions section`);
    }

    const question = questionsSection.questions.find(q => q.id === questionId);
    if (!question) {
      throw new Error(`Question ${questionId} not found in plan ${planId}`);
    }

    question.status = 'answered';
    question.answer = answer;
    plan.updatedAt = now();
    await visualPlanStore.save(plan);
    logger.info('Question answered in plan', { planId, questionId });
    return plan;
  }

  /** Request changes — sets status to changes-requested. */
  async requestChanges(
    planId: string,
    changes: { sectionId: string; body: string }[]
  ): Promise<VisualPlan> {
    const plan = visualPlanStore.get(planId);
    if (!plan) throw new Error(`Plan not found: ${planId}`);
    if (plan.status !== 'pending' && plan.status !== 'changes-requested') {
      throw new Error(`Plan not in reviewable state: ${plan.status}`);
    }

    const existing = new Set(plan.comments.map(c => `${c.sectionId}::${c.body}`));
    for (const c of changes) {
      const key = `${c.sectionId}::${c.body}`;
      if (existing.has(key)) continue;
      plan.comments.push({
        id: `change-${now()}-${Math.random().toString(36).slice(2, 6)}`,
        sectionId: c.sectionId,
        body: c.body,
        createdAt: now(),
      });
      existing.add(key);
    }
    plan.status = 'changes-requested';
    plan.updatedAt = now();
    await visualPlanStore.save(plan);
    this.emit('changesRequested', plan);
    logger.info('Changes requested on plan', { planId, changeCount: changes.length });
    return plan;
  }

  /** Approve selected tasks and dispatch them. */
  async approve(planId: string, taskIds: string[]): Promise<string[]> {
    const plan = visualPlanStore.get(planId);
    if (!plan) throw new Error(`Plan not found: ${planId}`);
    if (plan.status !== 'pending' && plan.status !== 'changes-requested') {
      throw new Error(`Plan not in reviewable state: ${plan.status}`);
    }
    if (!this.hooks) throw new Error('VisualPlan hooks not set');

    const taskSection = plan.sections.find(
      (s): s is { id: string; kind: 'tasks'; tasks: PlanTask[] } => s.kind === 'tasks'
    );
    const approvedSet = new Set(taskIds);
    const tasksToApprove = taskSection
      ? taskSection.tasks.filter((t) => approvedSet.has(t.id))
      : [];

    const persistedIds: string[] = [];
    for (const task of tasksToApprove) {
      try {
        const id = await this.hooks.persistTask(task, planId);
        persistedIds.push(id);
        if (this.hooks.notifyScheduler) this.hooks.notifyScheduler(id);
      } catch (err) {
        logger.warn('Failed to persist task', { taskId: task.id, error: String(err) });
      }
    }

    plan.status = persistedIds.length > 0 ? 'dispatched' : 'approved';
    plan.updatedAt = now();
    await visualPlanStore.save(plan);
    this.emit('dispatched', { plan, persistedIds });
    logger.info('Plan dispatched', { planId, dispatchedCount: persistedIds.length });
    return persistedIds;
  }
}

export const visualPlanService = new VisualPlanService();
