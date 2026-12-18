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
exports.tiktokPrefetch = void 0;
const https_1 = require("firebase-functions/v2/https");
const admin = __importStar(require("firebase-admin"));
const avatarHttpAccess_1 = require("./avatarHttpAccess");
const mediaPricing_1 = require("./mediaPricing");
if (!admin.apps.length) {
    admin.initializeApp();
}
const db = admin.firestore();
exports.tiktokPrefetch = (0, https_1.onRequest)({ cors: true, timeoutSeconds: 60, region: "us-central1" }, async (req, res) => {
    var _a;
    try {
        const caller = await (0, avatarHttpAccess_1.verifiedToken)(req, res);
        if (!caller)
            return;
        const { avatarId, profileUrl } = req.query;
        const requested = Number((_a = req.query.limit) !== null && _a !== void 0 ? _a : 10);
        const limit = Number.isSafeInteger(requested) ? Math.max(1, Math.min(20, requested)) : 10;
        if (!(0, mediaPricing_1.validMediaId)(avatarId) || typeof profileUrl !== 'string' ||
            !/^https:\/\/(?:www\.)?tiktok\.com\/@[\w.]+\/?$/.test(profileUrl)) {
            res.sendStatus(400);
            return;
        }
        const root = db.collection('avatars').doc(avatarId);
        const erasure = db.doc('accountErasures/' + caller.uid);
        const target = root.collection('social_accounts').doc('tiktok');
        const [avatar, deleted, initial] = await db.getAll(root, erasure, target);
        if (avatar.get('userId') !== caller.uid || avatar.get('deleting') || deleted.exists) {
            res.sendStatus(403);
            return;
        }
        const ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
        // Normalize URL (TikTok mag den Slash am Ende)
        const normalized = 'https://www.tiktok.com/' + profileUrl.split('/')[3] + '/';
        const r = await fetch(normalized, {
            headers: {
                "User-Agent": ua,
                Accept: "text/html",
                "Accept-Language": "en-US,en;q=0.9",
                Referer: "https://www.tiktok.com/",
            },
            redirect: "error", signal: AbortSignal.timeout(10000),
        });
        if (!r.ok)
            throw Error('Profile unavailable');
        const html = await r.text();
        const found = [];
        const seen = new Set();
        // Preferred: parse embedded JSON state
        try {
            const mJson = html.match(/<script id="SIGI_STATE"[^>]*>([\s\S]*?)<\/script>/);
            if (mJson && mJson[1]) {
                const state = JSON.parse(mJson[1]);
                const itemModule = (state === null || state === void 0 ? void 0 : state.ItemModule) || {};
                const ids = Object.keys(itemModule);
                for (const id of ids) {
                    const item = itemModule[id];
                    const author = (item === null || item === void 0 ? void 0 : item.author) ||
                        (item === null || item === void 0 ? void 0 : item.authorName) ||
                        (item === null || item === void 0 ? void 0 : item.authorUniqueId) ||
                        "";
                    if (typeof author === 'string' && /^[\w.]+$/.test(author) && /^\d+$/.test(id)) {
                        const url = `https://www.tiktok.com/@${author}/video/${id}`;
                        if (!seen.has(url)) {
                            seen.add(url);
                            found.push(url);
                        }
                        if (found.length >= limit)
                            break;
                    }
                }
            }
        }
        catch (_b) {
            // ignore, fallback to regex
        }
        // Fallback: regex video urls
        if (found.length < limit) {
            const re = /https:\/\/www\.tiktok\.com\/@[\w.]+\/video\/(\d+)/g;
            let m;
            while ((m = re.exec(html)) !== null) {
                const url = m[0];
                if (!seen.has(url)) {
                    seen.add(url);
                    found.push(url);
                }
                if (found.length >= limit)
                    break;
            }
        }
        // Additional fallback: relative links like /@user/video/123
        if (found.length < limit) {
            const reRel = /\/@[\w.]+\/video\/(\d+)/g;
            let m;
            while ((m = reRel.exec(html)) !== null) {
                const url = `https://www.tiktok.com${m[0]}`;
                if (!seen.has(url)) {
                    seen.add(url);
                    found.push(url);
                }
                if (found.length >= limit)
                    break;
            }
        }
        // Validate via TikTok oEmbed and keep only embeddable URLs
        const validated = [];
        for (const url of found) {
            if (validated.length >= limit)
                break;
            try {
                const resp = await fetch(`https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}`, {
                    headers: { "User-Agent": ua, Accept: "application/json" },
                    redirect: "error", signal: AbortSignal.timeout(10000),
                });
                if (resp.ok) {
                    validated.push(url);
                }
            }
            catch (_c) {
                // ignore single failures
            }
        }
        const manualUrls = validated.slice(0, limit);
        if (!manualUrls.length) {
            res.sendStatus(422);
            return;
        }
        const saved = await db.runTransaction(async (tx) => {
            const [owner, disabled, current] = await tx.getAll(root, erasure, target);
            if (disabled.exists || owner.get('userId') !== caller.uid || owner.get('deleting') ||
                current.exists !== initial.exists ||
                (current.exists && !current.updateTime.isEqual(initial.updateTime)))
                return false;
            tx.set(target, { providerName: 'TikTok', profileUrl, manualUrls,
                connected: true, updatedAt: Date.now() }, { merge: true });
            tx.set(root.collection('social_updates').doc('current'), { revision: admin.firestore.FieldValue.serverTimestamp() });
            return true;
        });
        if (!saved) {
            res.sendStatus(409);
            return;
        }
        // Browser/Client cacht Embeds selbst.
        res.json({ urlsCount: manualUrls.length, urls: manualUrls });
    }
    catch (_d) {
        res.status(500).json({ error: "prefetch failed" });
    }
});
//# sourceMappingURL=tiktok_prefetch.js.map