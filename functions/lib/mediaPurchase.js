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
exports.recordMomentDownload = exports.purchaseMediaWithCredits = void 0;
exports.buyMediaWithCredits = buyMediaWithCredits;
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const mediaBuyerAccess_1 = require("./mediaBuyerAccess");
const marketWallet_1 = require("./marketWallet");
const mediaDirectFees_1 = require("./mediaDirectFees");
const mediaMusicLicense_1 = require("./mediaMusicLicense");
const invoiceBasis_1 = require("./invoiceBasis");
const purchaseConfirmation_1 = require("./purchaseConfirmation");
const centWallet_1 = require("./centWallet");
const circles_1 = require("./circles");
const ghostLabels_1 = require("./ghostLabels");
const ghostWallet_1 = require("./ghostWallet");
const sellerDisclosure_1 = require("./sellerDisclosure");
const campaignOffers_1 = require("./campaignOffers");
const functions = __importStar(require("firebase-functions/v1"));
const admin = __importStar(require("firebase-admin"));
const mediaCreditStaging_1 = require("./mediaCreditStaging");
const mediaPricing_1 = require("./mediaPricing");
const mediaMoment_1 = require("./mediaMoment");
const mediaTimeline_1 = require("./mediaTimeline");
const mediaCheckoutReservation_1 = require("./mediaCheckoutReservation");
const mediaCheckout_1 = require("./mediaCheckout");
exports.purchaseMediaWithCredits = functions.https.onCall(async (data, context) => {
    var _a, _b, _c, _d, _e;
    const uid = (_a = context.auth) === null || _a === void 0 ? void 0 : _a.uid;
    if (!uid || ((_d = (_c = (_b = context.auth) === null || _b === void 0 ? void 0 : _b.token) === null || _c === void 0 ? void 0 : _c.firebase) === null || _d === void 0 ? void 0 : _d.sign_in_provider) === 'anonymous') {
        throw new functions.https.HttpsError('unauthenticated', 'User must be authenticated');
    }
    if ((data === null || data === void 0 ? void 0 : data.expectedBuyerId) !== undefined && data.expectedBuyerId !== uid)
        throw new functions.https.HttpsError('permission-denied', 'Account changed');
    if ((data === null || data === void 0 ? void 0 : data.whiteLabelId) != null)
        return (0, ghostLabels_1.redeemWhiteLabel)(uid, data);
    return buyMediaWithCredits(uid, data, mediaCheckout_1.getMediaStripe, (0, purchaseConfirmation_1.confirmedOrderAddress)((_e = context.auth) === null || _e === void 0 ? void 0 : _e.token));
});
exports.recordMomentDownload = functions.https.onCall(async (data, context) => {
    var _a;
    const uid = (_a = context.auth) === null || _a === void 0 ? void 0 : _a.uid;
    if (!uid || uid !== (data === null || data === void 0 ? void 0 : data.userId))
        throw new functions.https.HttpsError('permission-denied', 'Account changed');
    const { collection, id, avatarId, mediaType, mediaId } = data;
    if (!['moments', 'purchased_media'].includes(collection) || !(0, mediaPricing_1.validMediaId)(id) || !(0, mediaPricing_1.validMediaId)(avatarId)) {
        throw new functions.https.HttpsError('invalid-argument', 'Invalid library entry');
    }
    const ref = admin.firestore().collection('users').doc(uid).collection(collection).doc(id);
    return ref.firestore.runTransaction(async (tx) => {
        var _a, _b, _c, _d;
        const row = (await tx.get(ref)).data();
        const logicalId = (_a = row === null || row === void 0 ? void 0 : row.mediaId) !== null && _a !== void 0 ? _a : (collection === 'purchased_media' ? id : null);
        if (!row || row.avatarId !== avatarId || ((_b = row.type) !== null && _b !== void 0 ? _b : 'image') !== mediaType || (mediaId !== null && mediaId !== void 0 ? mediaId : null) !== logicalId) {
            throw new functions.https.HttpsError('not-found', 'Library entry changed');
        }
        const source = collection === 'moments' ? { momentId: id } : row;
        if (await (0, mediaBuyerAccess_1.revokedPurchase)(tx, source, id, undefined, uid))
            throw new functions.https.HttpsError('permission-denied', 'purchase-revoked');
        const current = (_c = row.downloadCount) !== null && _c !== void 0 ? _c : 0, maximum = (_d = row.maxDownloads) !== null && _d !== void 0 ? _d : 5;
        if (!Number.isSafeInteger(current) || current < 0 || !Number.isSafeInteger(maximum) || current >= maximum) {
            throw new functions.https.HttpsError('failed-precondition', 'Download limit reached');
        }
        tx.update(ref, { downloadCount: current + 1 });
        return { remaining: maximum - current - 1 };
    });
});
async function previousDelivery(tx, buyer, receipt, offer) {
    var _a, _b, _c, _d, _e, _f;
    const moment = buyer.collection('moments').doc((_b = (_a = receipt.data()) === null || _a === void 0 ? void 0 : _a.momentId) !== null && _b !== void 0 ? _b : receipt.id);
    const saved = await tx.get(moment);
    return { action: 'deliver', offer, moment, momentId: saved.exists ? moment.id : undefined,
        transactionId: receipt.get('transactionId'), created: false, copy: saved.exists && saved.get('copyPending') === true,
        receipt, downloadUrl: (_e = (_c = receipt.get('storedUrl')) !== null && _c !== void 0 ? _c : (_d = saved.data()) === null || _d === void 0 ? void 0 : _d.storedUrl) !== null && _e !== void 0 ? _e : offer.mediaUrl, staged: (_f = receipt.data()) === null || _f === void 0 ? void 0 : _f.stagedOrderKey };
}
async function historicalDelivery(tx, buyer, receipt, mediaId) {
    const row = receipt.data();
    if (await (0, mediaBuyerAccess_1.revokedPurchase)(tx, row, receipt.id, undefined, buyer.id))
        throw new functions.https.HttpsError('permission-denied', 'Diese Bestellung wurde erstattet.');
    if (row.delivery)
        return previousDelivery(tx, buyer, receipt, row.delivery);
    const moments = buyer.collection('moments');
    const original = row.mediaUrl || row.originalUrl;
    const direct = await tx.get(moments.doc((0, mediaPricing_1.validMediaId)(row.momentId) ? row.momentId : receipt.id));
    const matches = (doc) => {
        var _a, _b, _c;
        return doc.exists && doc.get('avatarId') === row.avatarId &&
            doc.get('type') === row.type && (!doc.get('mediaId') || doc.get('mediaId') === mediaId) &&
            (!doc.get('documentId') || !row.documentId || doc.get('documentId') === row.documentId) &&
            (!doc.get('receiptId') || doc.get('receiptId') === receipt.id) &&
            (!original || !doc.get('originalUrl') || original === doc.get('originalUrl')) &&
            (!doc.get('sourceCreatedAt') || row.purchasedAt == null ||
                ((_c = (_b = (_a = row.purchasedAt).toMillis) === null || _b === void 0 ? void 0 : _b.call(_a)) !== null && _c !== void 0 ? _c : row.purchasedAt) >= doc.get('sourceCreatedAt').toMillis());
    };
    let saved = matches(direct) && (row.momentId === direct.id || direct.get('receiptId') === receipt.id ||
        (original && direct.get('originalUrl') === original) || direct.get('mediaId') === mediaId) ? direct : undefined;
    if (!saved) {
        const scope = moments.where('avatarId', '==', row.avatarId).where('type', '==', row.type);
        // Some older Moments have a random key and only carry the original URL.
        if (original) {
            const candidates = (await tx.get(scope.where('originalUrl', '==', original).limit(2))).docs.filter(matches);
            if (candidates.length === 1)
                saved = candidates[0];
        }
        if (!saved) {
            const candidates = (await tx.get(scope.where('mediaId', '==', mediaId).limit(2))).docs.filter(matches);
            if (candidates.length === 1 && (!original || !candidates[0].get('originalUrl') ||
                candidates[0].get('originalUrl') === original))
                saved = candidates[0];
        }
    }
    const stored = saved === null || saved === void 0 ? void 0 : saved.get('storedUrl');
    const momentOriginal = saved === null || saved === void 0 ? void 0 : saved.get('originalUrl');
    const buyerCopy = stored && stored !== (momentOriginal || original) ? stored : row.storedUrl;
    let url = buyerCopy || stored || original || momentOriginal;
    if (!url) {
        const ledger = await tx.get(buyer.collection('transactions').where('avatarId', '==', row.avatarId)
            .where('mediaType', '==', row.type).where('mediaId', '==', mediaId));
        const urls = new Set(ledger.docs.filter(doc => doc.get('status') === 'completed' &&
            ['media_purchase', 'credit_spent'].includes(doc.get('type')) &&
            (!doc.get('receiptId') || doc.get('receiptId') === receipt.id) &&
            (!row.transactionId || doc.id === row.transactionId) &&
            (!row.documentId || !doc.get('documentId') ||
                doc.get('documentId') === row.documentId)).map(doc => doc.get('mediaUrl')).filter(Boolean));
        if (urls.size === 1)
            url = urls.values().next().value;
    }
    if (!url)
        throw new functions.https.HttpsError('failed-precondition', 'Historical media delivery unavailable');
    return { action: 'historical', receipt, momentId: saved === null || saved === void 0 ? void 0 : saved.id, downloadUrl: url, transactionId: row.transactionId };
}
async function purchaseAction(uid, data, snapshot, orderEmail) {
    const db = admin.firestore();
    const buyer = db.collection('users').doc(uid);
    return (0, mediaPricing_1.runMediaTransaction)(db, async (tx) => {
        var _a, _b, _c;
        if (await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid))
            throw new functions.https.HttpsError('failed-precondition', 'Account unavailable');
        // Delivery must also be recoverable if the seller has since renamed or removed the media row.
        const key = [data === null || data === void 0 ? void 0 : data.avatarId, data === null || data === void 0 ? void 0 : data.mediaType, (_b = (_a = data === null || data === void 0 ? void 0 : data.documentId) !== null && _a !== void 0 ? _a : snapshot === null || snapshot === void 0 ? void 0 : snapshot.offer.documentId) !== null && _b !== void 0 ? _b : data === null || data === void 0 ? void 0 : data.mediaId];
        const owned = buyer.collection('purchased_media');
        const scoped = owned.doc('media_' + (0, mediaPricing_1.mediaKey)(key));
        let offer;
        let medium;
        try {
            if ((data === null || data === void 0 ? void 0 : data.deliveryOnly) === true)
                throw new functions.https.HttpsError('not-found', 'No existing delivery');
            ({ offer, medium } = await (0, mediaPricing_1.readMediaSource)(tx, data !== null && data !== void 0 ? data : {}));
        }
        catch (error) {
            // Older clients can retry with a logical ID alone, even after the offer
            // row has gone. Recover only one unambiguous, server-issued receipt.
            if (!(error instanceof functions.https.HttpsError) || error.code !== 'not-found' ||
                !(0, mediaPricing_1.validMediaId)(data === null || data === void 0 ? void 0 : data.mediaId) || !(0, mediaPricing_1.validMediaId)(data === null || data === void 0 ? void 0 : data.avatarId) || !(0, mediaPricing_1.validMediaId)(data === null || data === void 0 ? void 0 : data.mediaType))
                throw error;
            // New clients send the exact receipt key when repairing a saved Moment.
            if (data.receiptId != null || data.momentId != null) {
                const exactId = (_c = data.receiptId) !== null && _c !== void 0 ? _c : data.momentId;
                if (!(0, mediaPricing_1.validMediaId)(exactId))
                    throw error;
                let exact = await tx.get(owned.doc(exactId));
                if (!data.receiptId) {
                    const linked = await tx.get(owned.where('momentId', '==', exactId).limit(2));
                    if (linked.size === 1)
                        exact = linked.docs[0];
                    else if (linked.size > 1)
                        throw error;
                }
                if (exact.exists && exact.get('avatarId') === data.avatarId && exact.get('type') === data.mediaType &&
                    (exact.get('mediaId') || exact.id) === data.mediaId &&
                    (!data.documentId || !exact.get('documentId') || exact.get('documentId') === data.documentId)) {
                    return historicalDelivery(tx, buyer, exact, data.mediaId);
                }
                if (data.receiptId != null)
                    throw error;
            }
            const previous = await tx.get(scoped);
            if (previous.exists && previous.get('mediaId') === data.mediaId && previous.get('avatarId') === data.avatarId &&
                previous.get('type') === data.mediaType)
                return historicalDelivery(tx, buyer, previous, data.mediaId);
            const legacy = await tx.get(owned.doc(data.mediaId));
            if (legacy.exists && legacy.get('avatarId') === data.avatarId && legacy.get('type') === data.mediaType &&
                (!data.documentId || !legacy.get('documentId') || legacy.get('documentId') === data.documentId)) {
                return historicalDelivery(tx, buyer, legacy, data.mediaId);
            }
            if (data.documentId != null)
                throw error;
            const matches = await tx.get(owned.where('avatarId', '==', data.avatarId).where('type', '==', data.mediaType)
                .where('mediaId', '==', data.mediaId).limit(2));
            if (matches.size !== 1 || !matches.docs[0].get('delivery'))
                throw error;
            return historicalDelivery(tx, buyer, matches.docs[0], data.mediaId);
        }
        const existing = await (0, mediaPricing_1.scopedReceipt)(tx, owned, offer.key, offer.documentId, offer.sourceCreated, [offer.mediaUrl, ...offer.historicalUrls], offer.sourceCreatedAt);
        const receipt = existing.ref;
        const [legacy, account] = await tx.getAll(owned.doc(offer.mediaId), buyer);
        if (existing.exists)
            return historicalDelivery(tx, buyer, existing, offer.mediaId);
        if (await (0, mediaPricing_1.legacyOwnership)(tx, legacy, offer, true)) {
            return historicalDelivery(tx, buyer, legacy, offer.mediaId);
        }
        (0, mediaPricing_1.requireSingleOffer)(offer);
        const ghostPoints = data.paymentMethod === 'ghost' ? await (0, circles_1.ghostOffer)(tx, uid, offer, data, snapshot ? 'reserved' : undefined) : 0;
        const promoted = !ghostPoints && await (0, campaignOffers_1.campaignAccess)(tx, data.campaignId, offer);
        if (data.campaignId && !promoted)
            throw new functions.https.HttpsError('failed-precondition', 'Kampagnenangebot nicht verfügbar.');
        if (!ghostPoints && offer.sellerId !== uid && !promoted && !(await (0, mediaTimeline_1.publishedItems)(tx, uid, offer.avatar, data, offer, undefined, 'reserved')).length) {
            throw new functions.https.HttpsError('permission-denied', 'Media is not published');
        }
        if (!ghostPoints)
            (0, mediaPricing_1.checkMediaQuote)(offer, typeof data.price === 'number' ? Math.round(data.price * 100) : null, data.currency);
        if (!account.exists)
            throw new functions.https.HttpsError('not-found', 'Buyer user not found');
        const credits = ghostPoints ? 0 : (0, mediaPricing_1.checkedCreditPrice)(offer, data.expectedCredits);
        if (credits && uid === offer.sellerId)
            throw new functions.https.HttpsError('failed-precondition', 'Keine Eigenkäufe.');
        const sellerProfile = offer.sellerId === uid ? account : await tx.get(db.collection('users').doc(offer.sellerId));
        if (credits)
            (0, mediaTimeline_1.requireReadySeller)(sellerProfile.data(), offer);
        const consent = credits ? (0, marketWallet_1.digitalConsent)(data, (0, sellerDisclosure_1.quotedSeller)(sellerProfile.data(), data.sellerRevision)) : null;
        const ghostDebit = ghostPoints ? await (0, ghostWallet_1.prepareGhostEntry)(tx, uid, 'redeem_' + receipt.id, -ghostPoints, 'redeem', { avatarId: offer.avatarId, circleId: data.circleId, documentId: offer.documentId, receiptId: receipt.id }) : null;
        const balance = ghostPoints ? 0 : (0, centWallet_1.walletAmount)(account.data());
        if (!Number.isSafeInteger(balance) || balance < credits) {
            throw new functions.https.HttpsError('failed-precondition', 'NOT_ENOUGH_CREDITS');
        }
        const active = await (0, mediaCheckoutReservation_1.currentOrder)(tx, uid, offer);
        if (active) {
            tx.update((0, mediaCheckoutReservation_1.orderRef)(active.orderKey), { closing: true });
            return { action: 'close', orderKey: active.orderKey };
        }
        // Let an earlier card payment reconcile first. Only the server can
        // supply the staged original on the second pass, checked again below.
        if (!snapshot)
            await (0, mediaPricing_1.requireGalleryMedia)(tx, medium);
        const path = (0, mediaMoment_1.creditSourcePath)(offer);
        if ((credits || ghostPoints) && !path)
            throw new functions.https.HttpsError('failed-precondition', mediaMoment_1.missingPaidOriginal);
        if (snapshot) {
            const prior = snapshot.offer;
            const priorPoster = prior.thumbUrl && (0, mediaMoment_1.sourcePath)(prior, prior.thumbUrl);
            if (!path || prior.key !== offer.key || prior.mediaId !== offer.mediaId || prior.sellerId !== offer.sellerId ||
                !prior.sourceCreatedAt.isEqual(offer.sourceCreatedAt) || (0, mediaPricing_1.sourceVersion)(prior) !== (0, mediaPricing_1.sourceVersion)(offer) ||
                (prior.thumbUrl !== offer.thumbUrl && (!priorPoster || !offer.thumbUrl || priorPoster !== (0, mediaMoment_1.sourcePath)(offer, offer.thumbUrl)))) {
                throw new functions.https.HttpsError('failed-precondition', 'Media offer changed');
            }
            await (0, mediaCreditStaging_1.requireCreditStage)(tx, receipt, snapshot.key);
        }
        const metadata = path ? await (0, mediaMoment_1.creditSourceMetadata)(path, snapshot === null || snapshot === void 0 ? void 0 : snapshot.generation) : undefined;
        await (0, mediaMusicLicense_1.quoteMusicLicense)(tx, [offer], { buyerId: uid, grossCents: credits, currency: 'eur', method: credits ? 'credits' : 'free',
            bundle: false, generation: metadata ? String(metadata.generation) : undefined });
        // Tariff-bearing downloads already require a card. Check before staging,
        // then again with the current seller snapshot in the debit transaction.
        const creditFee = credits ? (0, mediaDirectFees_1.roundedSaleFees)(credits, 0, marketWallet_1.mediaMinimumFeeCents, marketWallet_1.mediaCommissionBps) : undefined;
        if (creditFee && !(0, marketWallet_1.creditSaleCovered)(sellerProfile.data(), (0, marketWallet_1.creditSaleProceeds)(credits, creditFee)))
            throw (0, marketWallet_1.creditSaleUnavailable)();
        if (!snapshot && metadata) {
            return { action: 'prepare', offer, metadata, key: (0, mediaCreditStaging_1.reserveCreditStage)(tx, receipt) };
        }
        const method = ghostPoints ? 'ghost' : credits > 0 ? 'credits' : 'free';
        const timestamp = admin.firestore.FieldValue.serverTimestamp();
        const fields = { explicitContent: offer.explicitContent === true, mediaId: offer.mediaId, documentId: offer.documentId, avatarId: offer.avatarId,
            mediaUrl: offer.mediaUrl, mediaName: offer.mediaName, currency: offer.currency };
        const paidAmounts = { price: credits / 100, currency: 'eur', credits, offerCents: offer.cents, offerCurrency: offer.currency,
            ...(ghostPoints && { ghostPoints, paymentMethod: method, ...ghostWallet_1.zeroGhostAmounts, offerCents: 0, offerCurrency: 'eur' }) };
        const { avatar, musicRights: privateDeclaration, ...fieldsForDelivery } = offer;
        const deliverySnapshot = { ...fieldsForDelivery, ...(snapshot && { sourceGeneration: snapshot.generation }),
            ...(ghostPoints && { price: 0, cents: 0, credits: 0, currency: 'eur', paymentMethod: 'ghost' }) };
        const buyerTx = buyer.collection('transactions').doc();
        const moment = buyer.collection('moments').doc(receipt.id);
        const invoice = (0, invoiceBasis_1.invoiceBasis)({ ...fields, ...(consent && { deliveryConsent: consent }), currency: 'eur', amount: credits, credits,
            previewStoragePath: (0, mediaMoment_1.invoicePreviewPath)(uid, moment.id, deliverySnapshot, snapshot === null || snapshot === void 0 ? void 0 : snapshot.key) }, `D-${buyerTx.id}`, Date.now(), uid, account.data(), sellerProfile.data());
        if (credits > 0)
            invoice.confirmationId = (0, purchaseConfirmation_1.confirmationId)(buyerTx);
        tx.create(receipt, { ...fields, ...paidAmounts, type: offer.mediaType, purchasedAt: timestamp,
            paymentMethod: method, transactionId: buyerTx.id, momentId: moment.id, delivery: deliverySnapshot,
            ...(snapshot && { stagedOrderKey: snapshot.key, ...(credits > 0 && { deliveryEvidenceVersion: 1 }) }) });
        tx.create(moment, { ...(0, mediaMoment_1.purchasedMoment)(uid, moment.id, offer, method), ...paidAmounts, receiptId: receipt.id });
        const ledger = { ...fields, ...paidAmounts, receiptId: receipt.id, amount: credits, priceIncludesVat: true, status: 'completed', mediaType: offer.mediaType, createdAt: timestamp };
        if (promoted && credits > 0)
            tx.create((0, campaignOffers_1.campaignRef)(data.campaignId).collection('sales').doc(buyerTx.id), { ownerId: offer.sellerId, item: offer.key, cents: credits, currency: 'eur', at: timestamp });
        tx.create(buyerTx, { ...ledger, userId: uid, sellerId: offer.sellerId, credits,
            type: credits > 0 ? 'credit_spent' : 'media_purchase',
            ...(consent && { creditPayoutVersion: 2, creditUnit: 'cent', deliveryConsent: consent }),
            invoiceNumber: invoice.invoiceNumber, invoiceBasis: invoice });
        if (ghostDebit) {
            ghostDebit();
            tx.create(sellerProfile.ref.collection('ghostRedemptions').doc(buyerTx.id), {
                ...ghostWallet_1.zeroGhostAmounts, ghostPoints, avatarId: offer.avatarId, trackVersion: (0, mediaPricing_1.sourceVersion)(offer), mediaName: offer.mediaName, at: timestamp
            });
        }
        if (credits > 0) {
            (0, purchaseConfirmation_1.queueSingleConfirmation)(tx, buyerTx, uid, invoice, 'credits', offer.mediaName, (0, purchaseConfirmation_1.purchaseContract)(orderEmail));
            tx.update(buyer, (0, marketWallet_1.debitWallet)(account.data(), credits));
            (0, marketWallet_1.bookMediaSale)(tx, sellerProfile, { id: buyerTx.id, buyerId: uid, avatarId: offer.avatarId, mediaId: offer.mediaId,
                mediaName: offer.mediaName, gross: credits, stripeFee: 0, method: 'credits', creditFee });
        }
        return { action: 'deliver', offer: deliverySnapshot, moment, momentId: moment.id, transactionId: buyerTx.id, created: true, copy: true, downloadUrl: offer.mediaUrl, staged: snapshot === null || snapshot === void 0 ? void 0 : snapshot.key };
    });
}
async function buyMediaWithCredits(uid, data, client = mediaCheckout_1.getMediaStripe, orderEmail) {
    var _a, _b, _c;
    if ((data === null || data === void 0 ? void 0 : data.paymentMethod) === 'ghost')
        await (0, ghostWallet_1.syncGhostWallet)(uid);
    let snapshot;
    for (let attempt = 0; attempt < 5; attempt++) {
        let result;
        try {
            result = await (0, mediaCheckoutReservation_1.withCartCheck)(client, () => purchaseAction(uid, data, snapshot, orderEmail));
        }
        catch (error) {
            // Application-level validation precedes any debit. A transport failure,
            // on the other hand, may conceal a committed receipt that needs its copy.
            if (snapshot && error instanceof functions.https.HttpsError)
                await (0, mediaMoment_1.releaseCheckoutFiles)(snapshot.key);
            throw error;
        }
        if (result.action === 'prepare') {
            const { metadata, offer, key } = result;
            try {
                await (0, mediaMoment_1.stageCheckoutOriginal)(offer, key, metadata);
            }
            catch (error) {
                await (0, mediaMoment_1.releaseCheckoutFiles)(key);
                throw error;
            }
            snapshot = { offer, key, generation: String(metadata.generation) };
            continue;
        }
        if (result.action === 'close') {
            try {
                await (0, mediaCheckoutReservation_1.closeOrder)(result.orderKey, client, (session, account) => (0, mediaCheckout_1.handleMediaPurchaseWebhook)(session, admin, client, account));
            }
            catch (error) {
                if (snapshot)
                    await (0, mediaMoment_1.releaseCheckoutFiles)(snapshot.key);
                throw error;
            }
            continue;
        }
        if (result.action === 'historical') {
            if (snapshot)
                await (0, mediaMoment_1.releaseCheckoutFiles)(snapshot.key);
            const restored = await (0, mediaMoment_1.recoverRetiredLink)(result.receipt, result.downloadUrl);
            return { ok: true, momentCreated: false, ...(result.momentId && { momentId: result.momentId }),
                downloadUrl: restored !== null && restored !== void 0 ? restored : result.downloadUrl, transactionId: (_a = result.transactionId) !== null && _a !== void 0 ? _a : null };
        }
        if (snapshot && snapshot.key !== result.staged)
            await (0, mediaMoment_1.releaseCheckoutFiles)(snapshot.key);
        const downloadUrl = result.copy
            ? await (0, mediaMoment_1.copyPurchasedAsset)(result.moment, uid, result.offer, result.staged)
            : (_b = await (0, mediaMoment_1.recoverRetiredLink)(result.receipt, result.downloadUrl)) !== null && _b !== void 0 ? _b : result.downloadUrl;
        const saved = result.transactionId && (result.offer.price > 0 || result.offer.paymentMethod === 'ghost') ? (await result.moment.get()).get('downloadPage') : undefined;
        return { ok: true, momentCreated: result.created, ...(result.momentId && { momentId: result.momentId }),
            downloadUrl, ...(saved && { downloadPage: saved }), transactionId: (_c = result.transactionId) !== null && _c !== void 0 ? _c : null };
    }
    if (snapshot)
        await (0, mediaMoment_1.releaseCheckoutFiles)(snapshot.key);
    throw new functions.https.HttpsError('aborted', 'Checkout changed, please retry');
}
//# sourceMappingURL=mediaPurchase.js.map