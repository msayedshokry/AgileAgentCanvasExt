// ─── "Show Thread": which card a command was invoked on ─────────────────────
// The command runs from the artifacts tree (an item whose click command is
// selectArtifact(type, id)), from a Next Up row ({ kind: 'row', row: { id } }),
// from the card page (the id) or from the palette (nothing: ask).
// Pure, so it is tested without VS Code.

export const SHOW_THREAD_COMMAND = 'agileagentcanvas.showThread';

const isId = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= 200;

export function threadTargetOf(arg: unknown): string | null {
  if (isId(arg)) return arg.trim();
  if (!arg || typeof arg !== 'object') return null;
  const node = arg as { row?: { id?: unknown }; command?: { arguments?: unknown[] }; id?: unknown };
  if (isId(node.row?.id)) return node.row.id;
  const args = node.command?.arguments;
  if (Array.isArray(args) && isId(args[1])) return args[1];
  if (isId(node.id)) return node.id;
  return null;
}
