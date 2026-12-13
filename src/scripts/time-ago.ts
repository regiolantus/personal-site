// "3 min ago", "yesterday", "8 days ago": how long since an ISO time, for the
// now-playing and anilist cards.

/** "just now", "5 min ago", "3 hr ago", "yesterday", "4 days ago". */
export function timeAgo(iso: string | null): string {
  if (!iso) return "recently";
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (!(minutes >= 1)) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}
