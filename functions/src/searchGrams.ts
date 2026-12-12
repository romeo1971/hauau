export const overflowGram = '<overflow>';

export function searchGrams(name: string): string[] {
  const letters = Array.from(name);
  const grams = new Set<string>();
  for (let i = 0; i < letters.length; i++) {
    for (let width = 1; width <= 3 && i + width <= letters.length; width++) {
      grams.add(letters.slice(i, i + width).join(''));
    }
    // Firestore limits the index entries per document. Verify exceptionally long names
    // in the source document for every query instead of dropping potential matches.
    if (grams.size > 1024) return [overflowGram];
  }
  return [...grams];
}
