export interface CompetitionIdentity {
  name?: string | null;
  shortName?: string | null;
  league?: { name?: string | null; slug?: string | null; abbreviation?: string | null; shortName?: string | null; midsizeName?: string | null } | null;
  season?: { name?: string | null; displayName?: string | null } | null;
  seasonType?: { name?: string | null; abbreviation?: string | null } | null;
  competitions?: Array<{
    status?: { type?: { completed?: boolean | null } | null } | null;
    name?: string | null;
    type?: { text?: string | null; slug?: string | null; abbreviation?: string | null } | null;
    notes?: Array<{ headline?: string | null; type?: string | null }> | null;
  }> | null;
}

export function isFriendlyCompetition(event: CompetitionIdentity): boolean {
  const labels = [
    event.name,
    event.shortName,
    event.league?.name,
    event.league?.slug,
    event.league?.abbreviation,
    event.league?.shortName,
    event.league?.midsizeName,
    event.season?.name,
    event.season?.displayName,
    event.seasonType?.name,
    event.seasonType?.abbreviation,
    ...(event.competitions ?? []).flatMap((competition) => [
      competition.name,
      competition.type?.text,
      competition.type?.slug,
      competition.type?.abbreviation,
      ...(competition.notes ?? []).map((note) => note.headline),
    ]),
  ]
    .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
    .map((value) => value.toLowerCase().replace(/[._-]+/g, ' ').replace(/\s+/g, ' ').trim());

  return labels.some((label) =>
    /\b(friendlies|friendly|pre season|preseason|testimonial|exhibition)\b/.test(label)
  );
}

export function isCompetitiveRecentFormEvent(event: CompetitionIdentity): boolean {
  return !isFriendlyCompetition(event);
}

export function selectCompetitiveRecentFormEvents<T extends CompetitionIdentity>(
  events: T[],
  limit?: number
): T[] {
  const competitive = events.filter(isCompetitiveRecentFormEvent);
  if (typeof limit !== 'number') return competitive;
  if (limit <= 0) return [];
  return competitive.slice(-limit);
}
