"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.RejectedAdWrite = void 0;
exports.bookingChannels = bookingChannels;
exports.bookingProvider = bookingProvider;
function bookingChannels(c) {
    if (c.get('facebookBudget') == null)
        return ['meta', 'tiktok'];
    const channels = ['facebook', 'instagram', 'tiktok'];
    return channels.filter(key => c.get(key + 'Budget') > 0);
}
function bookingProvider(channel) {
    return channel === 'tiktok' ? 'tiktok' : 'meta';
}
// A provider can explicitly reject a write before creating an object.
// Timeouts and transport errors require read-back before any further creation.
class RejectedAdWrite extends Error {
}
exports.RejectedAdWrite = RejectedAdWrite;
//# sourceMappingURL=adProvisionTypes.js.map