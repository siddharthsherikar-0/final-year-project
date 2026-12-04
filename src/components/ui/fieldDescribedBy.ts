interface DescribedByOptions {
  error?: string;
  hint?: string;
}

/**
 * Resolves the ids a control should reference. Errors win over hints: when a
 * field is invalid the hint is hidden, so only the error is announced.
 */
export function fieldDescribedBy(
  id: string,
  { error, hint }: DescribedByOptions,
): string | undefined {
  if (error) return `${id}-error`;
  if (hint) return `${id}-hint`;
  return undefined;
}
