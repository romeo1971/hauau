import type {AdUnit} from '@agentads/sdk';

const origin = 'https://api.tryagentads.com';

export class AgentAdsBidError extends Error {
  constructor(readonly kind: 'http' | 'network' | 'timeout' | 'invalidResponse', readonly httpStatus?: number) {
    super('AgentAds bid: ' + kind);
  }
}

async function post(path: string, key: string, body: object, timeoutMs = 3000) {
  return fetch(origin + path, {
    method: 'POST',
    headers: {Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', 'X-AgentAds-SDK': '@agentads/sdk/0.5.0'},
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  });
}

interface BidContext {
  query: string;
  response: string;
}

// The SDK's fetchAd() reports a trackingId immediately on fill. Flutter paints
// later, so use the two distinct wire operations of the publisher protocol.
export async function reserveChatAd(key: string, {query, response}: BidContext, sessionId: string) {
  let httpStatus: number | undefined;
  let data: {filled?: unknown; requestId?: unknown; reason?: unknown; ad?: Partial<AdUnit>} | null;
  try {
    const result = await post('/v1/bid', key, {
      query, response, format: 'suffix', sessionId,
      context: {timestamp: Date.now(), responseLength: response.length},
    }, 8000);
    httpStatus = result.status;
    if (!result.ok) throw new AgentAdsBidError('http', httpStatus);
    data = await result.json();
  } catch (error) {
    if (error instanceof AgentAdsBidError) throw error;
    if (error instanceof SyntaxError) throw new AgentAdsBidError('invalidResponse', httpStatus);
    const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    throw new AgentAdsBidError(timedOut ? 'timeout' : 'network', httpStatus);
  }
  if (typeof data?.filled !== 'boolean') throw new AgentAdsBidError('invalidResponse', httpStatus);
  const receipt = {providerHttpStatus: httpStatus, providerFilled: data.filled,
    ...(typeof data.requestId === 'string' && /^[a-zA-Z0-9_-]{1,96}$/.test(data.requestId) ? {providerRequestId: data.requestId} : {}),
    ...(typeof data.reason === 'string' && /^[a-z][a-z0-9_-]{0,63}$/i.test(data.reason) ? {providerReason: data.reason} : {})};
  if (!data.filled) return {delivered: false, receipt} as const;
  const ad = data.ad;
  if (!ad || ![ad.headline, ad.cta, ad.description, ad.clickUrl].every(value => typeof value === 'string') ||
      !ad.headline?.trim() || !ad.cta?.trim()) return {delivered: true, receipt} as const;
  let url: URL;
  try { url = new URL(ad.clickUrl!); } catch { return {delivered: true, receipt} as const; }
  if (url.protocol !== 'https:' || url.username || url.password) return {delivered: true, receipt} as const;
  return {delivered: true, receipt, trackingId: typeof ad.trackingId === 'string' && ad.trackingId ? ad.trackingId : null, creative: {
    label: 'Ad', headline: ad.headline, description: ad.description!, cta: ad.cta, clickUrl: url.href,
  }} as const;
}

export async function reportDisplayedChatAd(key: string, trackingId: string) {
  const response = await post('/v1/events', key, {type: 'impression', trackingId});
  if (!response.ok) throw Error('AgentAds display acknowledgement failed');
}
