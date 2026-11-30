"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AgentAdsBidError = void 0;
exports.chatAdContext = chatAdContext;
exports.reserveChatAd = reserveChatAd;
exports.reportDisplayedChatAd = reportDisplayedChatAd;
const avatarProfileFacts_1 = require("./avatarProfileFacts");
const origin = 'https://api.tryagentads.com';
class AgentAdsBidError extends Error {
    constructor(kind, httpStatus) {
        super('AgentAds bid: ' + kind);
        this.kind = kind;
        this.httpStatus = httpStatus;
    }
}
exports.AgentAdsBidError = AgentAdsBidError;
async function post(path, key, body) {
    return fetch(origin + path, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', 'X-AgentAds-SDK': '@agentads/sdk/0.5.0' },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(3000),
    });
}
function excerpt(text, length) {
    return text.replace(/https?:\/\/\S+|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\+?\d[\d ().-]{6,}\d/gi, '…').slice(0, length);
}
function avatarKeywords(topics) {
    const profile = topics && typeof topics === 'object' ? topics : {};
    const keywords = new Set();
    for (const field of ['sport', 'animal', 'future', 'charity']) {
        const value = profile[field];
        if (typeof value === 'string') {
            const keyword = excerpt(value, 48).replace(/\s+/g, ' ').trim();
            if (keyword && keyword !== '…')
                keywords.add(keyword);
        }
    }
    const favorites = profile.favorites;
    if (Array.isArray(favorites)) {
        for (const topic of avatarProfileFacts_1.avatarFavoriteTopics) {
            if (favorites.includes(topic))
                keywords.add(topic);
        }
    }
    return Array.from(keywords);
}
// A known interest can occur in the question alone. Other terms need support
// from the answer as well. Greetings and conversational filler add no topic.
const interestWord = /^(?:fußball|fussball|basketball|tennis|golf|golfsport|golfen|sport|ski|radfahren|wandern|fashion|mode|kleidung|sneakers?|laufschuhe|fitness|yoga|kochen|ernährung|rezepte?|food|cooking|hund[e]?|katze[n]?|haustier[e]?|gorillas?|tierschutz|charity|space|robotik|robotics|roboters?|robotern|robots?|technik|technology|ki|ai|diy|heimwerken|beziehung|familie|family|beruf|career|reisen|travel|gaming|musik|music|fotografie|photography)$/iu;
const conversationWords = new Set(('hallo hello bonjour salut hola danke thanks thank vielen bitte welcome willkommen tschüss genau richtig schön super ' +
    'okay gerne gern immer wieder alles klar geht gehts heute today guten morgen abend morning evening ' +
    'cool gut gutem gute gutes findest hast hobbies hobbys hobby hobies ' +
    'fragen frage answer antwort gespräch reden sprechen helfen helfe hilfe möchtest wissen erzählen erzähl ' +
    'kannst können könnte würde hätte meinem meine meiner meinen einen einem einer diese dieser dieses ' +
    'sind bist habe haben denn doch mich dich sich sehr mehr auch aber oder über nach noch schon etwas ' +
    'what which where when how your youre about have could would like that this with more some very doing good ' +
    'great fine help there please chat talk speak tell howdy merci gracias bien ciao grazie ' +
    'buongiorno bonsoir привет спасибо здравствуйте 你好 谢谢 您好 こんにちは ありがとう').split(/\s+/));
const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
function chatKeywords(question, answer) {
    const words = (value) => Array.from(segmenter.segment(value.normalize('NFKC')))
        .filter(part => part.isWordLike).map(part => part.segment.toLowerCase());
    const prompt = words(excerpt(question, 500));
    const reply = new Set(words(excerpt(answer, 200)));
    const terms = new Set();
    const topicalPrompt = prompt.some(word => word.length >= 4 && !conversationWords.has(word));
    for (const word of prompt) {
        if (conversationWords.has(word) || word.length > 48 || !/\p{Letter}/u.test(word))
            continue;
        const substantial = word.length >= 4 || /[\p{Script=Han}\p{Script=Katakana}]/u.test(word) && word.length >= 2;
        if (interestWord.test(word) || substantial && reply.has(word))
            terms.add(word);
        if (terms.size === 8)
            break;
    }
    if (topicalPrompt) {
        for (const word of reply) {
            if (interestWord.test(word))
                terms.add(word);
        }
    }
    return Array.from(terms).slice(0, 8);
}
function chatAdContext(question, answer, topics) {
    const pool = avatarKeywords(topics);
    const context = chatKeywords(question, answer);
    const poolText = pool.join(', ');
    const poolTerms = new Set(pool.map(word => word.normalize('NFKC').toLowerCase()));
    const additional = [];
    let queryLength = poolText.length;
    // Put the current turn first for classification, reserving room for every avatar topic.
    for (const word of context) {
        const length = queryLength + (queryLength ? 2 : 0) + word.length;
        if (!poolTerms.has(word) && length <= 500) {
            additional.push(word);
            queryLength = length;
        }
    }
    const query = [...additional, ...pool].join(', ') || 'Avatar chat';
    const response = (context.join(', ') || poolText || 'Avatar chat').slice(0, 200);
    return { query, response, avatarTopicCount: pool.length, chatTopicCount: context.length };
}
// The SDK's fetchAd() reports a trackingId immediately on fill. Flutter paints
// later, so use the two distinct wire operations of the publisher protocol.
async function reserveChatAd(key, { query, response }, sessionId) {
    var _a, _b;
    let httpStatus;
    let data;
    try {
        const result = await post('/v1/bid', key, {
            query, response, format: 'suffix', sessionId,
            context: { timestamp: Date.now(), responseLength: response.length },
        });
        httpStatus = result.status;
        if (!result.ok)
            throw new AgentAdsBidError('http', httpStatus);
        data = await result.json();
    }
    catch (error) {
        if (error instanceof AgentAdsBidError)
            throw error;
        if (error instanceof SyntaxError)
            throw new AgentAdsBidError('invalidResponse', httpStatus);
        const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
        throw new AgentAdsBidError(timedOut ? 'timeout' : 'network', httpStatus);
    }
    if (typeof (data === null || data === void 0 ? void 0 : data.filled) !== 'boolean')
        throw new AgentAdsBidError('invalidResponse', httpStatus);
    const receipt = typeof data.requestId === 'string' && /^[a-zA-Z0-9_-]{1,96}$/.test(data.requestId)
        ? { providerRequestId: data.requestId } : {};
    if (!data.filled)
        return { delivered: false, ...receipt };
    const ad = data.ad;
    if (!ad || ![ad.headline, ad.cta, ad.description, ad.clickUrl].every(value => typeof value === 'string') ||
        !((_a = ad.headline) === null || _a === void 0 ? void 0 : _a.trim()) || !((_b = ad.cta) === null || _b === void 0 ? void 0 : _b.trim()))
        return { delivered: true, ...receipt };
    let url;
    try {
        url = new URL(ad.clickUrl);
    }
    catch (_c) {
        return { delivered: true, ...receipt };
    }
    if (url.protocol !== 'https:' || url.username || url.password)
        return { delivered: true, ...receipt };
    return { delivered: true, ...receipt, trackingId: typeof ad.trackingId === 'string' && ad.trackingId ? ad.trackingId : null, creative: {
            label: 'Ad', headline: ad.headline, description: ad.description, cta: ad.cta, clickUrl: url.href,
        } };
}
async function reportDisplayedChatAd(key, trackingId) {
    const response = await post('/v1/events', key, { type: 'impression', trackingId });
    if (!response.ok)
        throw Error('AgentAds display acknowledgement failed');
}
//# sourceMappingURL=chatAdProvider.js.map