"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AgentAdsBidError = void 0;
exports.reserveChatAd = reserveChatAd;
exports.reportDisplayedChatAd = reportDisplayedChatAd;
const origin = 'https://api.tryagentads.com';
class AgentAdsBidError extends Error {
    constructor(kind, httpStatus) {
        super('AgentAds bid: ' + kind);
        this.kind = kind;
        this.httpStatus = httpStatus;
    }
}
exports.AgentAdsBidError = AgentAdsBidError;
async function post(path, key, body, timeoutMs = 3000) {
    return fetch(origin + path, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', 'X-AgentAds-SDK': '@agentads/sdk/0.5.0' },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
    });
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
        }, 8000);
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
    const receipt = { providerHttpStatus: httpStatus, providerFilled: data.filled,
        ...(typeof data.requestId === 'string' && /^[a-zA-Z0-9_-]{1,96}$/.test(data.requestId) ? { providerRequestId: data.requestId } : {}),
        ...(typeof data.reason === 'string' && /^[a-z][a-z0-9_-]{0,63}$/i.test(data.reason) ? { providerReason: data.reason } : {}) };
    if (!data.filled)
        return { delivered: false, receipt };
    const ad = data.ad;
    if (!ad || ![ad.headline, ad.cta, ad.description, ad.clickUrl].every(value => typeof value === 'string') ||
        !((_a = ad.headline) === null || _a === void 0 ? void 0 : _a.trim()) || !((_b = ad.cta) === null || _b === void 0 ? void 0 : _b.trim()))
        return { delivered: true, receipt };
    let url;
    try {
        url = new URL(ad.clickUrl);
    }
    catch (_c) {
        return { delivered: true, receipt };
    }
    if (url.protocol !== 'https:' || url.username || url.password)
        return { delivered: true, receipt };
    return { delivered: true, receipt, trackingId: typeof ad.trackingId === 'string' && ad.trackingId ? ad.trackingId : null, creative: {
            label: 'Ad', headline: ad.headline, description: ad.description, cta: ad.cta, clickUrl: url.href,
        } };
}
async function reportDisplayedChatAd(key, trackingId) {
    const response = await post('/v1/events', key, { type: 'impression', trackingId });
    if (!response.ok)
        throw Error('AgentAds display acknowledgement failed');
}
//# sourceMappingURL=chatAdProvider.js.map