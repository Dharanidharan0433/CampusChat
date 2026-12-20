export function formatSessionLastActive(
  lastUsedAt: string | null | undefined,
  createdAt?: string | null,
  isCurrent?: boolean,
): string {
  if (isCurrent) return 'Active Now';
  const candidate = lastUsedAt ?? createdAt;
  if (!candidate) return 'Recently active';
  const parsed = new Date(candidate);
  if (Number.isNaN(parsed.getTime())) {
    if (createdAt && createdAt !== lastUsedAt) {
      const fallback = new Date(createdAt);
      if (!Number.isNaN(fallback.getTime())) {
        return `Last active ${fallback.toLocaleString(undefined, {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })}`;
      }
    }
    return 'Recently active';
  }
  return `Last active ${parsed.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })}`;
}
