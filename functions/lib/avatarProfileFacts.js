"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.avatarFavoriteTopics = void 0;
exports.avatarProfileFacts = avatarProfileFacts;
exports.avatarFavoriteTopics = ['Fashion', 'Healthy Food', 'Technology', 'DIY', 'Relationships', 'Family', 'Career'];
// The saved profile is owner-authored data. Only these fields belong in avatar knowledge.
function avatarProfileFacts(data) {
    if (!data || data.deleting === true)
        return '';
    const topics = data.chatAdTopics && typeof data.chatAdTopics === 'object'
        ? data.chatAdTopics : {};
    const facts = {};
    function add(key, value, limit) {
        if (typeof value !== 'string')
            return;
        const text = Array.from(value.trim()).slice(0, limit).join('');
        if (text)
            facts[key] = text;
    }
    add('bio', data.shortBio, 2500);
    add('favoriteSport', topics.sport, 48);
    add('favoriteAnimal', topics.animal, 48);
    add('futureInterests', topics.future, 48);
    add('supportedCause', topics.charity, 48);
    const favorites = topics.favorites;
    if (Array.isArray(favorites)) {
        const selected = exports.avatarFavoriteTopics.filter(topic => favorites.includes(topic));
        if (selected.length)
            facts.interests = selected;
    }
    return Object.keys(facts).length ? JSON.stringify(facts) : '';
}
//# sourceMappingURL=avatarProfileFacts.js.map