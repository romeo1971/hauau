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
exports.eraseAvatarInteractions = eraseAvatarInteractions;
exports.eraseRetiredAvatarData = eraseRetiredAvatarData;
exports.refundWalletAction = refundWalletAction;
exports.minimizeBillingProfile = minimizeBillingProfile;
exports.erasePrivateAccountData = erasePrivateAccountData;
exports.reconcileErasedAccount = reconcileErasedAccount;
const admin = __importStar(require("firebase-admin"));
const firestore_1 = require("firebase-admin/firestore");
const avatarTraining_1 = require("./avatarTraining");
const campaignArtistIndex_1 = require("./campaignArtistIndex");
const creditGifts_1 = require("./creditGifts");
const config_1 = require("./config");
const accountRightsErasure_1 = require("./accountRightsErasure");
const accountDeliveryErasure_1 = require("./accountDeliveryErasure");
const mediaPricing_1 = require("./mediaPricing");
const ownerStorage_1 = require("./ownerStorage");
// Share/device documents are outside the avatar tree. In particular, a
// previously deleted avatar can still have devices after its link was removed.
async function eraseAvatarInteractions(avatar, uid) {
    const db = avatar.firestore, id = avatar.id;
    const account = (0, mediaPricing_1.mediaKey)(['account', id, uid]);
    await db.recursiveDelete(db.collection('ghostShareSources').doc((0, mediaPricing_1.mediaKey)([id, uid])));
    await db.collection('ghostShareVisits').doc(account).delete();
    await db.collection('chatSponsorVisits').doc((0, mediaPricing_1.mediaKey)([uid, id])).delete();
    const matches = db.collection('ghostShareVisits').where('account', '==', account).select();
    for await (const row of matches.stream())
        await db.recursiveDelete(row.ref);
}
async function eraseRetiredAvatarData(avatar, uid, erasePersonalData = true) {
    const db = avatar.firestore, id = avatar.id;
    const current = await avatar.get();
    if (current.get('userId') || current.get('deletionReceipt') !== (0, mediaPricing_1.mediaKey)([uid, id])) {
        throw Error('Missing matching avatar retirement receipt');
    }
    await eraseAvatarInteractions(avatar, uid);
    const links = db.collection('ghostShareLinks').where('avatarId', '==', id).select('sender');
    for await (const link of links.stream()) {
        const sender = link.get('sender');
        if ((0, mediaPricing_1.validMediaId)(sender) && sender !== uid) {
            // The exact destination/sender pair owns this device tree even if
            // an interrupted cleanup already removed the parent. Delete the link
            // last so that a retry can still find the pair.
            const source = db.collection('ghostShareSources').doc((0, mediaPricing_1.mediaKey)([id, sender]));
            await db.recursiveDelete(source);
        }
        await link.ref.delete({ lastUpdateTime: link.updateTime });
    }
    if (!erasePersonalData)
        return;
    await (0, avatarTraining_1.retireTrainingSlots)(uid, id);
    // Drop only the retired avatar's projection. Never delete the permanent
    // ID reservation used by delayed uploads and purchase protection.
    await db.recursiveDelete(db.collection('campaignArtistDirectory').doc(id));
}
// Final service receipts need the debit/refund and any recorded consent,
// never the recording, generation ticket, model input or callback payload.
async function eraseTrainingData(profile) {
    const db = profile.firestore;
    for (const type of ['avatarTrainingPayments', 'liveAvatarPayments']) {
        const requests = db.collection(type).doc(profile.id).collection('requests');
        for await (const row of requests.stream()) {
            if (!['ready', 'refunded'].includes(row.get('state'))) {
                // Live generations are refunded by their settlement worker. Don't
                // discard their wallet or mark erasure complete before that happens.
                throw Error('Unsettled avatar generation');
            }
            const consent = row.get('voiceConsent');
            const condition = { lastUpdateTime: row.updateTime };
            if (row.get('credits') === 0 && !row.get('transactionId') && !row.get('refundTransactionId') && !consent) {
                await row.ref.delete(condition);
                continue;
            }
            const fields = ['avatarId', 'service', 'state', 'credits', 'creditUnit', 'transactionId', 'refundTransactionId',
                'createdAt', 'completedAt', 'readyAt', 'refundedAt', 'reason', 'voiceConsent'];
            const remove = {};
            for (const key of Object.keys(row.data()))
                if (!fields.includes(key))
                    remove[key] = firestore_1.FieldValue.delete();
            if (consent && typeof consent === 'object' && consent.samplePath !== undefined) {
                remove['voiceConsent.samplePath'] = firestore_1.FieldValue.delete();
            }
            if (Object.keys(remove).length)
                await row.ref.update(remove, condition);
        }
    }
}
// Dev-only credit tests have no buyer, invoice or payout. Require the entire
// wallet to reconcile against admin grants and completed previews. An unknown
// entry, consent, real purchase or missing counterpart keeps the evidence.
async function retireTestCredits(tx, user) {
    var _a;
    const profile = user.ref, db = profile.firestore, uid = profile.id;
    if (user.get('walletVersion') !== 2 || user.get('stripeCustomerId') || user.get('isSeller') ||
        user.get('creditsPurchased') !== 0 || user.get('creditsEarned') !== 0 || user.get('redeemableCredits') !== 0)
        return;
    const grants = await tx.get(db.collection('adminCreditGifts').where('userId', '==', uid));
    if (grants.empty || (0, config_1.activeProjectId)() !== 'hauau-dev')
        return;
    const [purchases, storage, ledger] = await Promise.all([
        tx.get(profile.collection('purchased_media').select().limit(1)), tx.get(db.doc('ownerStorage/' + uid)),
        tx.get(profile.collection('transactions')),
    ]);
    if (!purchases.empty || storage.exists)
        return;
    const credits = new Map();
    const giftFields = ['action', 'balanceAfter', 'createdAt', 'credits', 'days', 'giftUntil', 'issuer', 'months', 'replayProof', 'start', 'userId', 'weeks'];
    for (const grant of grants.docs) {
        if (Object.keys(grant.data()).some(k => !giftFields.includes(k)))
            return;
        const action = (_a = grant.get('action')) !== null && _a !== void 0 ? _a : 'gift', n = grant.get('credits');
        if (action === 'premium' && n === 0)
            continue;
        if (action !== 'gift' || !Number.isSafeInteger(n) || n <= 0)
            return;
        credits.set('gift_' + grant.id, n);
    }
    let added = 0, spent = 0;
    const requests = new Map();
    const fields = ['type', 'action', 'userId', 'credits', 'creditUnit', 'createdAt', 'status', 'service', 'avatarId', 'earnedUsed', 'generationRequestId'];
    for (const row of ledger.docs) {
        const n = row.get('credits');
        if (row.get('userId') !== uid || row.get('creditUnit') !== 'cent' || row.get('status') !== 'completed' ||
            !Number.isSafeInteger(n) || n <= 0 || Object.keys(row.data()).some(k => !fields.includes(k)))
            return;
        if (row.get('type') === 'credit_gift' && credits.get(row.id) === n) {
            credits.delete(row.id);
            added += n;
        }
        else {
            const request = row.get('generationRequestId');
            if (row.get('type') !== 'service_spent' || row.get('service') !== 'voiceClonePreview' ||
                row.get('earnedUsed') !== 0 || !(0, mediaPricing_1.validMediaId)(request) || requests.has(request) || !(0, mediaPricing_1.validMediaId)(row.get('avatarId')))
                return;
            requests.set(request, row);
            spent += n;
        }
    }
    if (credits.size || !Number.isSafeInteger(added) || !Number.isSafeInteger(spent) || added < spent ||
        user.get('credits') !== added - spent || user.get('creditsSpent') !== spent)
        return;
    const previews = [];
    if (requests.size) {
        const parent = db.collection('avatarTrainingPayments').doc(uid).collection('requests');
        const jobs = await tx.getAll(...Array.from(requests.keys(), id => parent.doc(id)));
        const avatars = new Set();
        for (const job of jobs) {
            const debit = requests.get(job.id);
            if (job.get('transactionId') !== debit.id || job.get('state') !== 'ready' || job.get('service') !== 'voiceClonePreview' ||
                job.get('voiceConsent') || job.get('refundTransactionId') || job.get('creditUnit') !== 'cent' ||
                job.get('credits') !== debit.get('credits') || job.get('avatarId') !== debit.get('avatarId'))
                return;
            avatars.add(job.get('avatarId'));
            previews.push(job.ref);
        }
        const retired = await tx.getAll(...Array.from(avatars, id => db.collection('avatars').doc(id)));
        if (retired.some(a => a.get('userId') || a.get('deletionReceipt') !== (0, mediaPricing_1.mediaKey)([uid, a.id])))
            return;
    }
    // The random gift number must never credit a subsequent holder of the
    // same address. No UID, recipient fingerprint, dates or amounts remain.
    for (const grant of grants.docs)
        tx.set(grant.ref, { retired: true });
    for (const row of ledger.docs)
        tx.delete(row.ref);
    for (const ref of previews)
        tx.delete(ref);
}
const financial = ['stripeConnectAccountId', 'stripeDirectChargeAccountId', 'pendingEarnings', 'totalEarnings',
    'creditsPurchased', 'creditsEarned', 'redeemableCredits', 'creditsFrozen', 'payoutsFrozen', 'pendingWithdrawal',
    'sellerDebtCents', 'musicReserveSurplusMicros', 'creditsPurchasedRemainder', 'creditsEarnedRemainder',
    'sellerDisconnectRequested', 'sellerDisconnecting', 'sellerDisconnectRequestedAccountId'];
const billingKeys = [...financial, 'walletVersion', 'stripeCustomerId', 'stripeConnectStatus', 'payoutsEnabled', 'isSeller',
    'credits', 'creditsSpent', 'creditsRemainder', 'creditsSpentRemainder', 'sellerDisconnectRequestedAt'];
// Historical sales still need a seller for chargebacks, including at a
// zero balance. A gift or consumption counter alone is not a paid wallet.
async function needsBillingProfile(tx, user, settlingAd) {
    const profile = user.ref;
    return financial.some(k => !!user.get(k)) ||
        !(await tx.get(profile.collection('sales').select().limit(1))).empty ||
        !(await tx.get(profile.collection('transactions').where('type', 'in', ['credit_purchase', 'credit_earned', 'media_direct_sale', 'media_connect_sale']).select().limit(1))).empty ||
        // During settlement the current ad still has its pre-refund balance.
        // Other outstanding reservations still need this wallet.
        (await tx.get(profile.firestore.collection('timelineAds').where('owner', '==', profile.id)
            .select('packageSize', 'reserved', 'spent', 'returned'))).docs.some(ad => {
            var _a, _b, _c;
            return ad.id !== (settlingAd === null || settlingAd === void 0 ? void 0 : settlingAd.id) && ad.get('packageSize') !== 1000 &&
                ((_a = ad.get('reserved')) !== null && _a !== void 0 ? _a : 0) - ((_b = ad.get('spent')) !== null && _b !== void 0 ? _b : 0) - ((_c = ad.get('returned')) !== null && _c !== void 0 ? _c : 0) > 0;
        });
}
// The profile phase can already have minimized the wallet just before the
// job commits "done". Check both phases without replaying account deletion.
async function refundWalletAction(tx, user, ad, earned) {
    const db = user.ref.firestore, uid = user.id;
    if (!user.exists || user.ref.parent.path !== 'users' || uid === 'global' ||
        ad.ref.parent.path !== 'timelineAds' || ad.get('owner') !== uid)
        return 'hold';
    const job = await tx.get(db.collection('accountErasures').doc(uid));
    if (job.get('erasePersonalData') !== true)
        return 'credit';
    // A reused identity cannot receive the former owner's refund either.
    if (!job.createTime || !user.createTime || user.createTime.toMillis() > job.createTime.toMillis())
        return 'hold';
    try {
        await admin.auth().getUser(uid);
        return 'hold';
    }
    catch (error) {
        if (error.code !== 'auth/user-not-found')
            throw error;
    }
    // Earlier steps still need the wallet. Normal profile cleanup will see
    // the settled ad and can then drop the wallet without another run.
    if (!['profile', 'done'].includes(job.get('phase')) || earned !== 0 ||
        Object.keys(user.data()).some(key => !billingKeys.includes(key)) ||
        (await tx.get(db.doc('campaignSettings/principal'))).get('uid') === uid ||
        await needsBillingProfile(tx, user, ad.ref))
        return 'credit';
    return 'remove';
}
async function minimizeBillingProfile(profile, personal = true) {
    const db = profile.firestore;
    await db.runTransaction(async (tx) => {
        const user = await tx.get(profile);
        if (!user.exists)
            return;
        const retain = personal ? await needsBillingProfile(tx, user) :
            billingKeys.some(k => k !== 'walletVersion' && !!user.get(k));
        if (!retain) {
            if (personal)
                await retireTestCredits(tx, user);
            tx.delete(profile);
            return;
        }
        tx.set(profile, Object.fromEntries(billingKeys.filter(k => user.get(k) != null).map(k => [k, user.get(k)])));
    });
}
// Also used by the targeted recovery of a previously completed self-erasure.
// Never recurse through users/{uid}: payment, sales and consent records have
// their own retention requirements and can survive a missing parent.
async function erasePrivateAccountData(profile) {
    const db = profile.firestore, uid = profile.id;
    const [job, principal] = await db.getAll(db.collection('accountErasures').doc(uid), db.doc('campaignSettings/principal'));
    if (profile.parent.path !== 'users' || !['profile', 'done'].includes(job.get('phase')) || job.get('erasePersonalData') !== true ||
        principal.get('uid') === uid || uid === 'global')
        throw Error('Unconfirmed erasure');
    await (0, accountRightsErasure_1.eraseUnsoldRights)(profile);
    // A checkout basket only coordinates the UI. The signed orders, sale
    // items and confirmation snapshots are independent of this draft.
    const baskets = db.collection('mediaCheckoutBaskets').where('uid', '==', uid).select();
    for await (const row of baskets.stream()) {
        await row.ref.delete({ lastUpdateTime: row.updateTime });
    }
    await (0, accountDeliveryErasure_1.erasePrivateDeliveries)(profile);
    await (0, creditGifts_1.redactCreditGiftRecipients)(db, uid);
    await eraseTrainingData(profile);
    for (const key of ['profile', 'recentCampaignPurchases', 'moments', 'videoTrimProgress', 'withdrawalQuotes']) {
        await db.recursiveDelete(profile.collection(key));
    }
    for (const key of ['ownerAvatarLists', 'ghostWallets'])
        await db.recursiveDelete(db.collection(key).doc(uid));
    await (0, ownerStorage_1.eraseOwnerStorageInventory)(uid);
    await minimizeBillingProfile(profile);
    await (0, campaignArtistIndex_1.projectArtistFavorites)(uid);
}
// Replay only the Firestore part for a specific confirmed self-erasure.
// A historical "done" is not permission to erase a new or active identity.
async function reconcileErasedAccount(uid) {
    if (!(0, mediaPricing_1.validMediaId)(uid) || uid === 'global')
        throw Error('Invalid erasure target');
    const db = admin.firestore(), profile = db.collection('users').doc(uid), job = db.collection('accountErasures').doc(uid);
    const [request, person, principal] = await db.getAll(job, profile, db.doc('campaignSettings/principal'));
    const completed = request.get('completedAt');
    if (request.get('erasePersonalData') !== true || request.get('phase') !== 'done' ||
        !(completed === null || completed === void 0 ? void 0 : completed.toMillis) || principal.get('uid') === uid || person.get('email') || person.get('uid') ||
        person.createTime && person.createTime.toMillis() > completed.toMillis()) {
        throw Error('Not a completed personal erasure');
    }
    try {
        await admin.auth().getUser(uid);
        throw Error('Account still active');
    }
    catch (error) {
        if (error.code !== 'auth/user-not-found')
            throw error;
    }
    const retired = db.collection('avatars').where('deletionReceipt', '>', '').select('deletionReceipt');
    for await (const row of retired.stream()) {
        if (row.get('deletionReceipt') === (0, mediaPricing_1.mediaKey)([uid, row.id]))
            await eraseRetiredAvatarData(row.ref, uid);
    }
    await erasePrivateAccountData(profile);
}
//# sourceMappingURL=accountPrivacy.js.map