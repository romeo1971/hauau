"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// Firebase discovery needs the complete export tree. In the dedicated
// callable containers, skip unrelated AI, payment and media registrations.
const target = process.env.FUNCTION_TARGET;
if (target === 'avatarEmbedPoster' || target === 'avatarSharePage' || target === 'prepareAvatarShareImage' ||
    target === 'moderateAvatar' || target === 'avatarAccess' || target === 'ghostAvatarShare' ||
    target === 'extractVideoFrameAtPosition') {
    const admin = require('firebase-admin');
    if (!admin.apps.length)
        admin.initializeApp();
    if (target === 'avatarEmbedPoster') {
        exports.avatarEmbedPoster = require('./avatarEmbedPoster').avatarEmbedPoster;
    }
    else if (target === 'avatarSharePage') {
        exports.avatarSharePage = require('./avatarSharePage').avatarSharePage;
    }
    else if (target === 'prepareAvatarShareImage') {
        exports.prepareAvatarShareImage = require('./avatarShareImage').prepareAvatarShareImage;
    }
    else if (target === 'moderateAvatar') {
        exports.moderateAvatar = require('./avatarModeration').moderateAvatar;
    }
    else if (target === 'ghostAvatarShare') {
        exports.ghostAvatarShare = require('./ghostAvatarShare').ghostAvatarShare;
    }
    else if (target === 'extractVideoFrameAtPosition') {
        exports.extractVideoFrameAtPosition = require('./videoPoster').extractVideoFrameAtPosition;
    }
    else {
        exports.avatarAccess = require('./avatarAccess').avatarAccess;
    }
}
else {
    module.exports = require('./index');
}
//# sourceMappingURL=runtime.js.map