// how alike two people's listening is, from each one's top artists with listen
// counts. no dom here, so the numbers are easy to test on their own.

export interface ArtistCount {
  name: string;
  listens: number;
}

export interface SharedArtist {
  /** spelled as my list spells it. */
  name: string;
  mine: number;
  theirs: number;
}

export interface TasteMatch {
  /**
   * 0 (nothing alike) to 1 (the same lists in the same proportions): the
   * square root of the lists' cosine, which spreads out the low end where
   * most pairs of strangers sit (a cosine of 0.01 shows as 10%, not 1%).
   */
  score: number;
  /** artists on both lists, the ones both of us play most first. */
  shared: SharedArtist[];
  /** my artists missing from their list, and theirs missing from mine, most played first. */
  onlyMine: ArtistCount[];
  onlyTheirs: ArtistCount[];
}

/**
 * the key two spellings of one artist share: unicode-compatible forms folded
 * (full-width letters, ligatures), case and runs of spaces ignored. accents
 * are kept, since stripping them would also merge distinct kana (か and が).
 */
export function artistKey(name: string): string {
  return name.normalize("NFKC").toLocaleLowerCase("en-US").replace(/\s+/g, " ").trim();
}

/**
 * compares two top-artist lists. the score comes from the cosine of the two
 * lists as vectors of log listen counts: the log keeps one obsession from drowning out
 * the rest of the list, and lists of any length or total compare fairly.
 */
export function matchTaste(mine: ArtistCount[], theirs: ArtistCount[]): TasteMatch {
  const a = byKey(mine);
  const b = byKey(theirs);

  let dot = 0;
  const shared: (SharedArtist & { weight: number })[] = [];
  for (const [key, mineArtist] of a) {
    const theirsArtist = b.get(key);
    if (!theirsArtist) continue;
    const wa = weight(mineArtist.listens);
    const wb = weight(theirsArtist.listens);
    dot += wa * wb;
    shared.push({ name: mineArtist.name, mine: mineArtist.listens, theirs: theirsArtist.listens, weight: wa * wb });
  }
  const norm = length(a) * length(b);
  const score = norm > 0 ? Math.sqrt(Math.min(1, dot / norm)) : 0;

  shared.sort((x, y) => y.weight - x.weight || x.name.localeCompare(y.name));
  return {
    score,
    shared: shared.map(({ name, mine, theirs }) => ({ name, mine, theirs })),
    onlyMine: missingFrom(a, b),
    onlyTheirs: missingFrom(b, a),
  };
}

/**
 * a name for a score, one per fifth of the scale. read from the rounded
 * percent, so the name always agrees with the number shown beside it.
 */
export function matchLabel(score: number): string {
  const percent = Math.round(score * 100);
  if (percent >= 80) return "Shotgun + Full Aux Control";
  if (percent >= 60) return "Co-DJs";
  if (percent >= 40) return "Aux privileges granted";
  if (percent >= 20) return "Aux on probation";
  return "Banned from the aux";
}

/** one entry per key, listens of two spellings added, first spelling kept, most played first. */
function byKey(list: ArtistCount[]): Map<string, ArtistCount> {
  const out = new Map<string, ArtistCount>();
  for (const { name, listens } of list) {
    if (!(listens > 0)) continue;
    const key = artistKey(name);
    if (!key) continue;
    const seen = out.get(key);
    if (seen) seen.listens += listens;
    else out.set(key, { name, listens });
  }
  return new Map([...out].sort(([, x], [, y]) => y.listens - x.listens));
}

function weight(listens: number): number {
  return Math.log1p(listens);
}

function length(list: Map<string, ArtistCount>): number {
  let sum = 0;
  for (const { listens } of list.values()) sum += weight(listens) ** 2;
  return Math.sqrt(sum);
}

function missingFrom(list: Map<string, ArtistCount>, other: Map<string, ArtistCount>): ArtistCount[] {
  return [...list].filter(([key]) => !other.has(key)).map(([, artist]) => ({ ...artist }));
}
