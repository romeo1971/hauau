"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.overflowGram = void 0;
exports.searchGrams = searchGrams;
exports.overflowGram = '<overflow>';
function searchGrams(name) {
    const letters = Array.from(name);
    const grams = new Set();
    for (let i = 0; i < letters.length; i++) {
        for (let width = 1; width <= 3 && i + width <= letters.length; width++) {
            grams.add(letters.slice(i, i + width).join(''));
        }
        // Firestore limits the index entries per document. Verify exceptionally long names
        // in the source document for every query instead of dropping potential matches.
        if (grams.size > 1024)
            return [exports.overflowGram];
    }
    return [...grams];
}
//# sourceMappingURL=searchGrams.js.map