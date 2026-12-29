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
exports.avatarSharePage = void 0;
exports.shareOrigin = shareOrigin;
exports.shareResponse = shareResponse;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const node_crypto_1 = require("node:crypto");
const config_1 = require("./config");
const avatarPublication_1 = require("./avatarPublication");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const publicAvatarDirectory_1 = require("./publicAvatarDirectory");
const avatarShareImage_1 = require("./avatarShareImage");
// Firebase forwards the complete Hosting path. No fragment or referrer
// participates in the lookup and preview fetches never call the reward API.
const route = /^\/s\/([A-Za-z0-9_-]{32})\/(?:([a-f0-9]{16})|([a-f0-9]{64})\.jpg)$/;
const escape = (text) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&#39;');
function shareOrigin(project, host) {
    const allowed = [project + '.web.app', project + '.firebaseapp.com'];
    if (project === 'hauau-prod')
        allowed.push('hauau.de', 'www.hauau.de');
    return 'https://' + (allowed.includes(host) ? host : allowed[0]);
}
async function destination(db, code) {
    return db.runTransaction(async (tx) => {
        const matches = await tx.get(db.collectionGroup('avatarShareRoutes').where('code', '==', code).limit(2));
        if (matches.size !== 1)
            return null;
        const link = matches.docs[0], ref = link.ref.parent.parent;
        if (link.id !== 'current' || (ref === null || ref === void 0 ? void 0 : ref.parent.path) !== 'avatars')
            return null;
        const avatar = await tx.get(ref);
        const owner = avatar.get('userId');
        if (!avatar.exists || avatar.get('deleting') || !(await (0, stripeAccountOwner_1.activeAccountOwners)(db, [owner], tx)).has(owner))
            return null;
        return avatar;
    }, { readOnly: true });
}
async function shareResponse(db, path, origin) {
    const match = route.exec(path);
    if (!match)
        return null;
    const [, code, , photo] = match;
    const avatar = await destination(db, code);
    if (!avatar)
        return null;
    const live = (0, avatarPublication_1.isLiveAvatar)(avatar);
    if (photo) {
        if (!live)
            return null;
        const jpeg = await (0, avatarShareImage_1.avatarShareImage)(avatar, photo);
        return jpeg ? { type: 'image/jpeg', body: jpeg } : null;
    }
    const profile = live ? (0, publicAvatarDirectory_1.projectPublicAvatar)(avatar.id, avatar.data()) : null;
    const title = profile ? (0, publicAvatarDirectory_1.releasedAvatarName)(profile) : 'hauau';
    const description = (profile === null || profile === void 0 ? void 0 : profile.shortBio) ? Array.from(profile.shortBio).slice(0, 80).join('') : 'hauau · HOW•ARE•U';
    const version = live ? await (0, avatarShareImage_1.avatarShareImageVersion)(avatar) : null;
    const image = version ? origin + '/s/' + code + '/' + version + '.jpg' : null;
    // Use the existing visitor route. The only accepted fragment value is
    // the existing optional attribution token, never a caller-provided path.
    const target = '/#/feed/' + encodeURIComponent(avatar.id);
    const nonce = (0, node_crypto_1.randomBytes)(18).toString('base64');
    const html = `<!doctype html><html><head><meta charset="utf-8">
<title>${escape(title)}</title>
<meta property="og:type" content="website">
<meta property="og:title" content="${escape(title)}">
<meta property="og:description" content="${escape(description)}">
<meta property="og:url" content="${escape(origin + path)}">
${image ? `<meta property="og:image" content="${escape(image)}">
<meta property="og:image:secure_url" content="${escape(image)}">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="600">
<meta property="og:image:height" content="600">
<meta property="og:image:alt" content="${escape(title)}">` : ''}
<meta name="viewport" content="width=device-width,initial-scale=1">
</head><body><a href="${escape(target)}">${escape(title)}</a>
<script nonce="${nonce}">const token=/^#share=([A-Za-z0-9_-]{32})$/.exec(location.hash);
location.replace(${JSON.stringify(target)}+(token?'?share='+token[1]:''));</script></body></html>`;
    return { type: 'text/html; charset=utf-8', body: html, nonce };
}
exports.avatarSharePage = (0, https_1.onRequest)({
    region: 'us-central1', invoker: 'public', memory: '512MiB', concurrency: 4, timeoutSeconds: 30,
}, async (req, res) => {
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' });
    if (!['GET', 'HEAD'].includes(req.method)) {
        res.set('Allow', 'GET, HEAD').status(405).end();
        return;
    }
    try {
        const origin = shareOrigin((0, config_1.activeProjectId)(), req.hostname);
        const response = await shareResponse(admin.firestore(), req.path, origin);
        if (!response) {
            res.status(404).end();
            return;
        }
        if (response.nonce)
            res.set('Content-Security-Policy', "default-src 'none'; script-src 'nonce-" + response.nonce + "'; base-uri 'none'; frame-ancestors 'none'");
        res.set('Content-Type', response.type).status(200).send(response.body);
    }
    catch (_a) {
        res.status(503).end();
    }
});
//# sourceMappingURL=avatarSharePage.js.map