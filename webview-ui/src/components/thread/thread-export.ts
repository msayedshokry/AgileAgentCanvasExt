/**
 * A card's thread as Markdown, to paste into a pull request, a ticket or a
 * chat: where it sits, why, proof, checklists, relations, what needs
 * attention and the next step. Pure (tested without React).
 */
import type { CardThread, ThreadRef } from './thread-model';

const refLine = (r: ThreadRef): string => `- ${r.id} — ${r.title} (${r.status})`;

function section(title: string, lines: string[]): string[] {
  return lines.length ? ['', `### ${title}`, '', ...lines] : [];
}

function proof(t: CardThread): string[] {
  const out: string[] = [];
  if (t.acceptance) out.push(`- Acceptance: ${t.acceptance.met} of ${t.acceptance.total} criteria verified`);
  if (t.progress) out.push(`- Progress: ${t.progress.done} of ${t.progress.total} ${t.progress.unit} done`);
  else if (t.tasks) out.push(`- Tasks: ${t.tasks.done} of ${t.tasks.total} done`);
  if (t.tests) {
    const { passed, failed, total, flaky = [], stale = [] } = t.tests;
    const flags = [flaky.length && `${flaky.length} flaky`, stale.length && `${stale.length} stale`].filter(Boolean).join(', ');
    out.push(`- Tests: ${passed} of ${total} passing${failed ? `, ${failed} failing` : ''}${flags ? ` (${flags})` : ''}`);
  }
  if (t.dod) {
    const required = t.dod.filter(d => d.required);
    out.push(`- Definition of Done: ${required.filter(d => d.confirmed).length} of ${required.length} required items confirmed`);
  }
  if (t.code) out.push(`- Code: ${t.code.files} file${t.code.files === 1 ? '' : 's'}${t.code.commits ? `, ${t.code.commits} commit${t.code.commits === 1 ? '' : 's'}` : ''}`);
  if (t.ux.length) out.push(`- UX: ${t.ux.join(', ')}`);
  return out;
}

export function threadMarkdown(t: CardThread): string {
  const lines: string[] = [
    `## ${t.card.id}: ${t.card.title}`,
    '',
    `**Status:** ${t.card.status}${t.path.length ? ` · **Path:** ${t.path.map(r => r.id).join(' › ')}` : ''}`,
  ];
  if (t.signOff) lines.push(t.signOff.outdated ? `**Sign-off:** outdated (was ${t.signOff.by}, ${t.signOff.at.slice(0, 10)})` : `**Signed off:** ${t.signOff.by}, ${t.signOff.at.slice(0, 10)}`);
  const why = t.whyFull ?? t.why;
  if (why) lines.push('', why);
  lines.push(
    ...section('Proof', proof(t)),
    ...section('Acceptance criteria', t.criteria.map(c => `- [${c.verified ? 'x' : ' '}] ${c.id}${c.text && c.text !== c.id ? ` ${c.text}` : ''}${c.untested ? ' _(no test)_' : ''}`)),
    ...section('Tasks', t.taskList.map(task => `- [${task.done ? 'x' : ' '}] ${task.id} ${task.text}`.trimEnd())),
    ...section('Definition of Done', (t.dod ?? []).map(d => `- [${d.confirmed ? 'x' : ' '}] ${d.item}${d.required ? '' : ' _(optional)_'}`)),
    ...section('Test cases', t.testCases.map(tc => `- ${tc.id} ${tc.title} (${tc.status}${tc.flaky ? ', flaky' : ''}${tc.stale ? ', stale' : ''}${tc.quarantined ? ', quarantined' : ''})`)),
    ...section('Made of', t.children.map(refLine)),
    ...section('Depends on', t.dependsOn.map(refLine)),
    ...section('Blocks', t.blocks.map(refLine)),
    ...section('Traces to', t.tracesTo.map(refLine)),
    ...section('Traced by', t.tracedBy.map(refLine)),
    ...section('Needs attention', [...(t.suspect.length ? [`- Changed since checked: ${t.suspect.join(', ')}`] : []), ...(t.tests?.failing ?? []).map(f => `- ${f.id} fails${f.title ? `: ${f.title}` : ''}`), ...t.gaps.messages.map(m => `- ${m}`)]),
  );
  if (t.nextUp) lines.push('', `**Next up:** ${t.nextUp.step} (${t.nextUp.role})`);
  return `${lines.join('\n')}\n`;
}
