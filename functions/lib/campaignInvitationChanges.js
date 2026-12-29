"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.notifyCampaignConsentChange = exports.notifyCampaignInvitationChange = void 0;
const node_util_1 = require("node:util");
const firestore_1 = require("firebase-functions/v2/firestore");
const campaignOffers_1 = require("./campaignOffers");
const campaignSeats_1 = require("./campaignSeats");
const source = 'ownerCampaigns/{campaignId}';
const options = { region: 'us-central1', retry: true };
const owners = (c) => (0, campaignOffers_1.isEditorialCampaign)(c) ? c.get('owners') || [] : [];
const inbox = (c, uid) => c.ref.firestore.collection('users').doc(uid).collection('campaignInvitations').doc(c.id);
// Signals carry no offer data. Even a delayed delivery makes the client read
// current authorized details. Older campaigns may have no inbox entry at all.
exports.notifyCampaignInvitationChange = (0, firestore_1.onDocumentWritten)({ ...options, document: source }, async (event) => {
    if (!event.data)
        return;
    const { before, after } = event.data;
    const changed = [...new Set([...owners(before), ...owners(after)])].filter(uid => !(0, node_util_1.isDeepStrictEqual)((0, campaignOffers_1.ownerInvitation)(before, uid), (0, campaignOffers_1.ownerInvitation)(after, uid)));
    if (!changed.length)
        return;
    await after.ref.firestore.runTransaction(async (tx) => {
        const [current, ...messages] = await tx.getAll(after.ref, ...changed.map(uid => inbox(after, uid)));
        const recipients = await (0, campaignSeats_1.invitationRecipients)(tx, after.ref.firestore, changed);
        const allowed = new Set(owners(current));
        for (const [i, uid] of changed.entries()) {
            if (!recipients.has(uid))
                continue;
            const message = messages[i], member = allowed.has(uid);
            // A notification created/updated with the original campaign write
            // already woke this listener. Compare at Firestore timestamp precision.
            const changedAt = after.updateTime || (member ? current.updateTime : undefined);
            const signaled = message.get('offerChange') === event.id ||
                (changedAt && message.updateTime && message.updateTime.valueOf() >= changedAt.valueOf());
            if (member) {
                if (!signaled)
                    tx.set(message.ref, { offerChange: event.id }, { merge: true });
            }
            else {
                // Clearing even a historically absent inbox must wake a detail listener.
                // The marker has no createdAt, so it disappears from the Flutter inbox.
                const cleared = message.exists && Object.keys(message.data()).every(key => key === 'offerChange');
                if (!cleared || !signaled)
                    tx.set(message.ref, { offerChange: event.id });
            }
        }
    });
});
// Legacy paid offers record approval separately, before payment changes the
// campaign itself. Only this recipient's receipt existence affects the card.
exports.notifyCampaignConsentChange = (0, firestore_1.onDocumentWritten)({ ...options, document: source + '/consents/{uid}' }, async (event) => {
    if (!event.data || event.data.before.exists === event.data.after.exists)
        return;
    const ref = event.data.after.ref.parent.parent, uid = event.params.uid;
    await ref.firestore.runTransaction(async (tx) => {
        const campaign = await tx.get(ref);
        if (!owners(campaign).includes(uid) || (0, campaignSeats_1.isRound)(campaign) || campaign.get('status') !== 'invited' || campaign.get('confirmed').includes(uid))
            return;
        if ((await (0, campaignSeats_1.invitationRecipients)(tx, ref.firestore, [uid])).has(uid))
            tx.set(inbox(campaign, uid), { consentChange: event.id }, { merge: true });
    });
});
//# sourceMappingURL=campaignInvitationChanges.js.map