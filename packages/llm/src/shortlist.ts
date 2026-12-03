/**
 * Shortlist clusters before expensive local inference.
 * Rank by global importance + discovery, then take unique set covering
 * briefing / horizon / discovery budgets.
 */
export function shortlistClusterIds(
  clusters: Array<{
    id: string;
    globalImportance: number;
    discoveryScore: number;
  }>,
  opts: { briefingLength: number; horizonCount?: number; discoveryCount?: number },
): string[] {
  const horizonCount = opts.horizonCount ?? 6;
  const discoveryCount = opts.discoveryCount ?? 2;
  const byImportance = [...clusters].sort(
    (a, b) => b.globalImportance - a.globalImportance,
  );
  const byDiscovery = [...clusters].sort(
    (a, b) => b.discoveryScore - a.discoveryScore,
  );
  const ids = new Set<string>();
  for (const c of byImportance.slice(0, opts.briefingLength)) ids.add(c.id);
  for (const c of byImportance.slice(0, horizonCount)) ids.add(c.id);
  for (const c of byDiscovery.slice(0, discoveryCount)) ids.add(c.id);
  return [...ids];
}
