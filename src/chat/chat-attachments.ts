// ─── What you attached to a chat message, for an agent CLI ───────────────────
// The CLI works in your project and reads files itself, so attachments
// (#file, a selection, a pasted image) become a short list in the message:
// each file's path, with the lines when only part was attached. Images and
// other data are saved under the output folder so the CLI can open them.

import * as fs from 'fs';
import * as path from 'path';

/** Attachments larger than this are not saved (the list says so). */
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

/** A reference as the chat hands it over, reduced to what matters here. */
export type Attachment =
  | { readonly kind: 'file'; readonly path: string; readonly lines?: { readonly start: number; readonly end: number } }
  | { readonly kind: 'data'; readonly mimeType: string; readonly data: Uint8Array; readonly name?: string }
  | { readonly kind: 'text'; readonly name: string; readonly text: string };

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'application/pdf': 'pdf' };

/** Save attached data where the CLI can read it; returns the file's path, or undefined when too large. */
export function saveAttachment(outputFolder: string, a: Extract<Attachment, { kind: 'data' }>, stamp = Date.now()): string | undefined {
  if (a.data.byteLength > MAX_ATTACHMENT_BYTES) return undefined;
  const dir = path.join(outputFolder, '_terminal-output', 'chat', 'attachments');
  fs.mkdirSync(dir, { recursive: true });
  const base = (a.name ?? 'attachment').replace(/[^A-Za-z0-9._-]/g, '_').replace(/\.[A-Za-z0-9]+$/, '');
  const file = path.join(dir, `${stamp}-${base}.${EXT[a.mimeType] ?? 'bin'}`);
  fs.writeFileSync(file, a.data);
  return file;
}

type RefLike = { readonly id?: string; readonly name?: string; readonly value?: unknown };
type UriLike = { readonly fsPath: string };
type RangeLike = { readonly start: { readonly line: number }; readonly end: { readonly line: number } };
const isUri = (v: unknown): v is UriLike => !!v && typeof (v as UriLike).fsPath === 'string';

/** The chat's references (#file, a selection, an image) as attachments; others are left out. */
export async function toAttachments(references: readonly RefLike[]): Promise<Attachment[]> {
  const out: Attachment[] = [];
  for (const ref of references) {
    const v = ref.value as { uri?: unknown; range?: RangeLike; mimeType?: unknown; data?: unknown } | string | undefined;
    if (isUri(v)) out.push({ kind: 'file', path: v.fsPath });
    else if (v && typeof v === 'object' && isUri(v.uri) && v.range) out.push({ kind: 'file', path: v.uri.fsPath, lines: { start: v.range.start.line + 1, end: v.range.end.line + 1 } });
    else if (v && typeof v === 'object' && typeof v.mimeType === 'string' && typeof v.data === 'function') {
      try { out.push({ kind: 'data', mimeType: v.mimeType, data: await (v.data as () => Promise<Uint8Array>)(), name: ref.name }); } catch { /* unreadable: skip */ }
    } else if (typeof v === 'string' && v.trim()) out.push({ kind: 'text', name: ref.name ?? ref.id ?? 'text', text: v });
  }
  return out;
}

/** The message with a list of what was attached (unchanged when nothing was). */
export function withAttachments(prompt: string, attachments: readonly Attachment[], outputFolder: string): string {
  if (attachments.length === 0) return prompt;
  const slash = (p: string) => p.replace(/\\/g, '/');
  const stamp = Date.now();
  const lines = attachments.map((a, i) => {
    switch (a.kind) {
      case 'file':
        return `- ${slash(a.path)}${a.lines ? ` (lines ${a.lines.start}-${a.lines.end})` : ''}`;
      case 'data': {
        const saved = saveAttachment(outputFolder, a, stamp + i);
        return saved ? `- ${slash(saved)} (${a.mimeType}, attached by the user)` : `- ${a.name ?? 'an attachment'} (${a.mimeType}, too large to pass on)`;
      }
      case 'text':
        return `- ${a.name}:\n\`\`\`\n${a.text}\n\`\`\``;
      default:
        return '';
    }
  }).filter(Boolean);
  return `${prompt}\n\n## Attached\nThe user attached these; read them as needed:\n${lines.join('\n')}`;
}
