export type BlockFormat = 'markdown' | 'hash' | 'json';

function markers(format: 'markdown' | 'hash'): { begin: string; end: string } {
  if (format === 'hash') {
    return { begin: '# apex:begin v1', end: '# apex:end' };
  }
  return { begin: '<!-- apex:begin v1 -->', end: '<!-- apex:end -->' };
}

export function applyManagedBlock(existing: string | null, body: string, format: BlockFormat): string {
  if (format === 'json') {
    const incoming = JSON.parse(body) as Record<string, unknown>;
    if (!existing || existing.trim().length === 0) {
      return JSON.stringify(incoming, null, 2) + '\n';
    }
    try {
      const current = JSON.parse(existing) as Record<string, unknown>;
      const merged: Record<string, unknown> = { ...current };
      if (incoming.hooks && typeof incoming.hooks === 'object') {
        const currentHooks =
          current.hooks && typeof current.hooks === 'object' ? (current.hooks as Record<string, unknown>) : {};
        merged.hooks = { ...currentHooks, ...(incoming.hooks as Record<string, unknown>) };
      } else {
        Object.assign(merged, incoming);
      }
      return JSON.stringify(merged, null, 2) + '\n';
    } catch {
      return JSON.stringify(incoming, null, 2) + '\n';
    }
  }

  const { begin, end } = markers(format);
  const block = `${begin}\n${body.trimEnd()}\n${end}`;
  if (!existing || existing.trim().length === 0) {
    return `${block}\n`;
  }

  const normExisting = existing.replace(/\r\n/g, '\n');
  const beginIdx = normExisting.indexOf(begin);
  const endIdx = normExisting.indexOf(end);

  if (beginIdx !== -1 && endIdx !== -1 && endIdx > beginIdx) {
    const before = normExisting.slice(0, beginIdx);
    const after = normExisting.slice(endIdx + end.length);
    const result = `${before}${block}${after}`;
    return result.endsWith('\n') ? result : `${result}\n`;
  }

  const separator = normExisting.endsWith('\n') ? '\n' : '\n\n';
  return `${normExisting}${separator}${block}\n`;
}

export function removeManagedBlock(existing: string, format: BlockFormat): string | null {
  if (format === 'json') {
    try {
      const parsed = JSON.parse(existing) as Record<string, unknown>;
      if (parsed.hooks && typeof parsed.hooks === 'object') {
        delete parsed.hooks;
      }
      if (Object.keys(parsed).length === 0) return null;
      return JSON.stringify(parsed, null, 2) + '\n';
    } catch {
      return existing;
    }
  }

  const { begin, end } = markers(format);
  const norm = existing.replace(/\r\n/g, '\n');
  const beginIdx = norm.indexOf(begin);
  const endIdx = norm.indexOf(end);
  if (beginIdx === -1 || endIdx === -1 || endIdx < beginIdx) {
    return existing;
  }

  const before = norm.slice(0, beginIdx).trimEnd();
  const after = norm.slice(endIdx + end.length).trimStart();
  const combined = [before, after].filter(Boolean).join('\n\n');
  if (combined.trim().length === 0) return null;
  return `${combined}\n`;
}
