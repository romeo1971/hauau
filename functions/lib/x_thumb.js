"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.xThumb = void 0;
const https_1 = require("firebase-functions/v2/https");
const admin = __importStar(require("firebase-admin"));
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
async function fetchText(url) {
    const r = await fetch(url, {
        headers: {
            'User-Agent': UA,
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9,de;q=0.8',
            Referer: 'https://x.com/',
        },
        redirect: 'error',
    });
    return r.ok ? r.text() : '';
}
function postUrl(raw) {
    if (typeof raw !== 'string')
        return;
    const match = raw.trim().match(/^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/(\w{1,32}|i\/web)\/status\/(\d+)(?:[/?#].*)?$/i);
    return match ? { url: 'https://x.com/' + match[1] + '/status/' + match[2], id: match[2] } : undefined;
}
function extractThumb(html) {
    const mOg = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
    if (mOg && mOg[1])
        return mOg[1];
    const mTw = html.match(/<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i);
    if (mTw && mTw[1])
        return mTw[1];
    return null;
}
// This compatibility endpoint knows only the public status, never an avatar.
// Keep the preview at its source. No independent copy or access grant survives.
function imageUrl(raw, legacy = false) {
    if (typeof raw !== 'string')
        return;
    let url;
    try {
        url = new URL(raw.replace(/&amp;/g, '&'));
    }
    catch (_a) {
        return;
    }
    if (url.protocol !== 'https:' || url.port || url.username || url.password)
        return;
    if (/^(?:pbs|abs|video|ton|p)\.twimg\.com$/.test(url.hostname))
        return url.href;
    // An old client can finish displaying a URL it already holds. Storage
    // itself verifies the existing signature. Never mint or extend one here.
    if (!legacy || !(url.searchParams.has('Signature') || url.searchParams.has('X-Goog-Signature')))
        return;
    const bucket = admin.storage().bucket().name;
    const path = url.hostname === 'storage.googleapis.com' && url.pathname.startsWith('/' + bucket + '/')
        ? url.pathname.slice(bucket.length + 1) : url.hostname === bucket + '.storage.googleapis.com' ? url.pathname : '';
    return /^\/social\/x\/\d+\.jpg$/.test(path) ? url.href : undefined;
}
exports.xThumb = (0, https_1.onRequest)({ cors: true, region: 'us-central1', timeoutSeconds: 20 }, async (req, res) => {
    var _a, _b, _c, _d;
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.sendStatus(405);
        return;
    }
    try {
        // Proxy raw image when ?img=... is provided
        if (req.query.img !== undefined) {
            const img = imageUrl(req.query.img, true);
            if (!img) {
                res.status(400).json({ error: 'invalid image' });
                return;
            }
            try {
                const r = await fetch(img, {
                    headers: {
                        'User-Agent': UA,
                        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
                        Referer: 'https://x.com/',
                    },
                    redirect: 'error',
                });
                if (!r.ok) {
                    res.status(r.status || 502).send('bad gateway');
                    return;
                }
                const ct = (_a = r.headers.get('content-type')) === null || _a === void 0 ? void 0 : _a.split(';')[0].trim();
                if (!ct || !/^image\/(?:jpeg|png|webp|gif|avif|apng)$/i.test(ct)) {
                    res.sendStatus(415);
                    return;
                }
                res.setHeader('content-type', ct);
                const buf = Buffer.from(await r.arrayBuffer());
                res.status(200).send(buf);
                return;
            }
            catch (_e) {
                res.status(502).json({ error: 'proxy failed' });
                return;
            }
        }
        const post = postUrl(req.query.url);
        if (!post) {
            res.status(400).json({ error: 'invalid url' });
            return;
        }
        const { url, id } = post;
        // 0) Unofficial CDN JSON (stabil: liefert photos/video_poster)
        try {
            const cdn = await fetch(`https://cdn.syndication.twimg.com/tweet?id=${encodeURIComponent(id)}`, {
                headers: { 'User-Agent': UA, Accept: 'application/json', Referer: 'https://x.com/' },
                redirect: 'error',
            });
            if (cdn.ok) {
                const j = await cdn.json();
                const title = typeof (j === null || j === void 0 ? void 0 : j.text) === 'string' ? j.text.trim() : undefined;
                const thumb = (_d = imageUrl((_c = (_b = j === null || j === void 0 ? void 0 : j.photos) === null || _b === void 0 ? void 0 : _b[0]) === null || _c === void 0 ? void 0 : _c.url)) !== null && _d !== void 0 ? _d : imageUrl(j === null || j === void 0 ? void 0 : j.video_poster);
                if (thumb) {
                    res.status(200).json({ thumb, title: title || undefined });
                    return;
                }
            }
        }
        catch (_f) { }
        // 1) Versuche direkt die Statusseite
        try {
            const html = await fetchText(url);
            const thumb = imageUrl(extractThumb(html));
            const mTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
                || html.match(/<meta[^>]+name=["']twitter:title["'][^>]+content=["']([^"']+)["']/i)
                || html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i);
            const title = mTitle && mTitle[1] ? mTitle[1] : null;
            if (thumb) {
                res.status(200).json({ thumb, title: title || undefined });
                return;
            }
        }
        catch (_g) { }
        // 2) publish.oembed (liefert oft nur HTML, aber manchmal Bilder in Cards)
        try {
            const o = await fetch(`https://publish.twitter.com/oembed?url=${encodeURIComponent(url)}`, {
                headers: { 'User-Agent': UA, Accept: 'application/json' },
                redirect: 'error',
            });
            if (o.ok) {
                const j = await o.json();
                const html = String((j === null || j === void 0 ? void 0 : j.html) || '');
                // Schätze Bild-URL aus eingebetteten img (falls vorhanden)
                const mImg = html.match(/<img[^>]+src=["']([^"']+)["']/i);
                const thumb = imageUrl(mImg === null || mImg === void 0 ? void 0 : mImg[1]);
                if (thumb) {
                    // Versuch, Titel zu schätzen: entferne Tags aus HTML
                    const txt = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
                    res.status(200).json({ thumb, title: txt || undefined });
                    return;
                }
            }
        }
        catch (_h) { }
        // 3) Fallback: r.jina.ai statisches HTML
        try {
            const jinaUrl = `https://r.jina.ai/http://${url.replace(/^https?:\/\//, '')}`;
            const r = await fetch(jinaUrl, { headers: { 'User-Agent': UA, Accept: 'text/html' }, redirect: 'error' });
            if (r.ok) {
                const html = await r.text();
                const thumb = imageUrl(extractThumb(html));
                const mTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
                    || html.match(/<meta[^>]+name=["']twitter:title["'][^>]+content=["']([^"']+)["']/i)
                    || html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i);
                const title = mTitle && mTitle[1] ? mTitle[1] : null;
                if (thumb) {
                    res.status(200).json({ thumb, title: title || undefined });
                    return;
                }
            }
        }
        catch (_j) { }
        res.status(404).json({ error: 'thumb not found' });
    }
    catch (_k) {
        res.status(500).json({ error: 'internal error' });
    }
});
//# sourceMappingURL=x_thumb.js.map