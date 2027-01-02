// loads the slices of the japanese hand (src/styles/oyatsupokke.css) before the
// words that need them show. a slice that lands makes the browser lay out text
// again: firefox flashes the page, and the words jump in size.

/** each character asked for so far, by fallback, so a repeat costs nothing. */
const asked = new Map<string, Promise<unknown>>();

/**
 * fetches what `text` needs: oyatsupokke, or `fallback` for a character it lacks.
 * settles once the text can be drawn for good, and never rejects: when a font
 * fails to load, the words still show, in a fallback face.
 */
export async function loadJapanese(text: string, fallback: string): Promise<void> {
  await Promise.all(
    Array.from(new Set(text), (char) => {
      const key = `${fallback} ${char}`;
      let loading = asked.get(key);
      if (!loading) {
        loading = document.fonts
          .load("1em Oyatsupokke", char)
          .then((faces) => (faces.length > 0 ? faces : document.fonts.load(`1em "${fallback}"`, char)))
          .catch(() => {});
        asked.set(key, loading);
      }
      return loading;
    })
  );
}
