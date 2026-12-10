export function getEspnSoccerTeamLogoUrl(teamId: string | number | null | undefined): string | null {
  const id = String(teamId ?? '').trim();
  if (!/^\d{1,12}$/.test(id)) return null;
  return `https://a.espncdn.com/i/teamlogos/soccer/500/${id}.png`;
}
