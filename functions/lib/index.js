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
var __exportStar = (this && this.__exportStar) || function(m, exports) {
    for (var p in m) if (p !== "default" && !Object.prototype.hasOwnProperty.call(exports, p)) __createBinding(exports, m, p);
};
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ghostCreditOverview = exports.reconcileGhostCash = exports.ghostCashCheckout = exports.ghostRelease = exports.ghostLabelAction = exports.expireFanVideos = exports.fanVideoAction = exports.circleAction = exports.reconcileMediaSellerTaxRefund = exports.retryMediaConnectSales = exports.settleMediaConnectSale = exports.reconcileSellerWithdrawals = exports.sellerWithdrawal = exports.verifyMediaCheckoutReturn = exports.mediaCheckoutWebhook = exports.handleMediaPurchaseWebhook = exports.createMediaCheckoutSession = exports.copyMediaToMoments = exports.cancelMediaCheckout = exports.manageGalleryStorage = exports.ownerObjectDeleted = exports.ownerObjectFinalized = exports.reserveOwnerStorage = exports.manageStorageSubscription = exports.syncAvatarProfileKnowledge = exports.getMomentAvatarLabels = exports.getEmbedComments = exports.avatarCommunity = exports.prepareOwnerAvatarList = exports.indexOwnerAvatarList = exports.notifyPublicAvatarChange = exports.getPublicAvatars = exports.evictAvatarPoster = exports.avatarEmbedPoster = exports.artistIndex = exports.retireProfileImage = exports.processAccountErasure = exports.onHauauAccountDeleted = exports.manageAccountErasure = exports.onDeletedAuthorHeldTextRemoved = exports.onDeletedAuthorTextRemoved = exports.pruneCommentNames = exports.trackCommentNames = exports.resolveReportedAuthor = exports.moderateAvatar = exports.resumeAvatarMediaRevocation = exports.indexPrivateAvatarNames = exports.avatarAccess = exports.indexAvatarFavoriteMembers = exports.authorizeLiveSpeech = void 0;
exports.onProfileVideoSourceChanged = exports.onMediaCreateSetVideoThumb = exports.onMediaCreateSetImageThumb = exports.onMediaCreateSetAudioThumb = exports.onMediaCreateSetAvatarImage = exports.onMediaObjectDelete = exports.backfillAudioWaveforms = exports.backfillAudioThumbsAllAvatars = exports.backfillThumbsAllAvatars = exports.cleanAllAvatarsNow = exports.retryWeeklyMediaMaintenance = exports.advanceWeeklyMediaMaintenance = exports.scheduledStorageClean = exports.cleanStorageAndFixDocThumbs = exports.tts = exports.testTTS = exports.healthCheck = exports.preparedChatContext = exports.syncPreparedAnswer = exports.retryCampaignAdBookings = exports.startCampaignAdBooking = exports.paidPromotion = exports.processPromotionCampaigns = exports.campaignWithdrawal = exports.manageAdConnections = exports.suggestCampaignCandidates = exports.notifyCampaignConsentChange = exports.notifyCampaignInvitationChange = exports.gravityChatAd = exports.chatAdPlacement = exports.promotionAction = exports.avatarPreparedContent = exports.generateLiveVideo = exports.backfillVideoPreviews = exports.generateVideoPreview = exports.queueReplacedVideoObject = exports.queueVideoPreview = exports.getMediaOfferPreview = exports.imageThumbnail = exports.getMediaTimelineOffers = exports.onCreditMediaStageExpired = exports.retryPurchaseConfirmations = exports.sendPurchaseConfirmation = exports.campaignMediaDownload = exports.campaignMediaCheckout = exports.closeTimelineAds = exports.timelineAdAction = exports.prepareAvatarShareImage = exports.avatarSharePage = exports.ghostAvatarShare = void 0;
exports.generateMissingVideoThumbs = exports.manageLegalDeclarations = exports.submitLegalDeclaration = exports.finishHeroMp4 = exports.trimVideo = exports.extractVideoFrameAtPosition = exports.backfillVideoDocuments = exports.backfillOriginalFileNames = exports.onTimelineAssetDelete = exports.onMediaRevisionJobWrite = exports.onGalleryUploadCancelled = exports.reconcileAbandonedGalleryUploads = exports.onMediaReplacementCleanup = exports.onMediaDeleteCleanup = exports.validateRAGSystem = exports.generateAvatarResponse = exports.processDocument = exports.talkingHeadCallback = exports.talkingHeadStatus = exports.createTalkingHeadJob = exports.llm = exports.restoreAvatarCovers = exports.prepareAccountDeletion = exports.deleteOwnedAvatar = exports.releaseStalledLiveAvatarPayments = exports.getPaidLiveAvatarStatus = exports.createPaidLiveAvatar = exports.cleanupPrivateVoiceSample = exports.removePrivateVoiceSample = exports.retireAvatarVoices = exports.generateAvatarTraining = exports.spendServiceCredits = exports.normalizeCreditWallet = exports.verifyGalleryTrack = exports.manageMediaMusicRights = exports.setAvatarBundle = exports.getAvatarBundleEditor = exports.setSellerDisclosure = exports.fixVideoAspectRatios = exports.onMediaCreateSetDocumentThumb = void 0;
const chatCapabilities_1 = require("./chatCapabilities");
/**
 * Haupt-Cloud Function für Live AI-Assistenten
 * Stand: 04.09.2025 - Mit geklonter Stimme und Echtzeit-Video-Lippensynchronisation
 */
require("dotenv/config");
const liveSpeech_1 = require("./liveSpeech");
var liveSpeech_2 = require("./liveSpeech");
Object.defineProperty(exports, "authorizeLiveSpeech", { enumerable: true, get: function () { return liveSpeech_2.authorizeLiveSpeech; } });
const functions = __importStar(require("firebase-functions/v1"));
const admin = __importStar(require("firebase-admin"));
const cors_1 = __importDefault(require("cors"));
const textToSpeech_1 = require("./textToSpeech");
const vertexAI_1 = require("./vertexAI");
const config_1 = require("./config");
const rag_service_1 = require("./rag_service");
const providerWork_1 = require("./providerWork");
const pinecone_service_1 = require("./pinecone_service");
const accountErasure_1 = require("./accountErasure");
const avatarProfileFacts_1 = require("./avatarProfileFacts");
const avatarHttpAccess_1 = require("./avatarHttpAccess");
const node_fetch_1 = __importDefault(require("node-fetch"));
// import OpenAI from 'openai'; // Nicht benötigt, nutzen native fetch
const promises_1 = require("node:stream/promises");
const ffmpeg_static_1 = __importDefault(require("ffmpeg-static"));
const fluent_ffmpeg_1 = __importDefault(require("fluent-ffmpeg"));
const fs = __importStar(require("fs"));
const os = __importStar(require("os"));
const crypto_1 = require("crypto");
const path = __importStar(require("path"));
const sharp_1 = __importDefault(require("sharp"));
const videoPoster_1 = require("./videoPoster");
const avatarModeration_1 = require("./avatarModeration");
const audioWaveform_1 = require("./audioWaveform");
const mediaDeletion_1 = require("./mediaDeletion");
const mediaMaintenance_1 = require("./mediaMaintenance");
const functionsStorage = __importStar(require("firebase-functions/v2/storage"));
const https_1 = require("firebase-functions/v2/https");
// Exports
var avatarFavoriteMembers_1 = require("./avatarFavoriteMembers");
Object.defineProperty(exports, "indexAvatarFavoriteMembers", { enumerable: true, get: function () { return avatarFavoriteMembers_1.indexAvatarFavoriteMembers; } });
var avatarAccess_1 = require("./avatarAccess");
Object.defineProperty(exports, "avatarAccess", { enumerable: true, get: function () { return avatarAccess_1.avatarAccess; } });
Object.defineProperty(exports, "indexPrivateAvatarNames", { enumerable: true, get: function () { return avatarAccess_1.indexPrivateAvatarNames; } });
var avatarMediaRevocation_1 = require("./avatarMediaRevocation");
Object.defineProperty(exports, "resumeAvatarMediaRevocation", { enumerable: true, get: function () { return avatarMediaRevocation_1.resumeAvatarMediaRevocation; } });
var avatarModeration_2 = require("./avatarModeration");
Object.defineProperty(exports, "moderateAvatar", { enumerable: true, get: function () { return avatarModeration_2.moderateAvatar; } });
Object.defineProperty(exports, "resolveReportedAuthor", { enumerable: true, get: function () { return avatarModeration_2.resolveReportedAuthor; } });
var commentNameHistory_1 = require("./commentNameHistory");
Object.defineProperty(exports, "trackCommentNames", { enumerable: true, get: function () { return commentNameHistory_1.trackCommentNames; } });
Object.defineProperty(exports, "pruneCommentNames", { enumerable: true, get: function () { return commentNameHistory_1.pruneCommentNames; } });
Object.defineProperty(exports, "onDeletedAuthorTextRemoved", { enumerable: true, get: function () { return commentNameHistory_1.onDeletedAuthorTextRemoved; } });
Object.defineProperty(exports, "onDeletedAuthorHeldTextRemoved", { enumerable: true, get: function () { return commentNameHistory_1.onDeletedAuthorHeldTextRemoved; } });
const deletedAccountRecords_1 = require("./deletedAccountRecords");
const accountErasure_2 = require("./accountErasure");
const mediaMoment_1 = require("./mediaMoment");
var accountErasure_3 = require("./accountErasure");
Object.defineProperty(exports, "manageAccountErasure", { enumerable: true, get: function () { return accountErasure_3.manageAccountErasure; } });
Object.defineProperty(exports, "onHauauAccountDeleted", { enumerable: true, get: function () { return accountErasure_3.onHauauAccountDeleted; } });
Object.defineProperty(exports, "processAccountErasure", { enumerable: true, get: function () { return accountErasure_3.processAccountErasure; } });
Object.defineProperty(exports, "retireProfileImage", { enumerable: true, get: function () { return accountErasure_3.retireProfileImage; } });
__exportStar(require("./avatarChat"), exports);
var campaignArtistIndex_1 = require("./campaignArtistIndex");
Object.defineProperty(exports, "artistIndex", { enumerable: true, get: function () { return campaignArtistIndex_1.artistIndex; } });
var avatarEmbedPoster_1 = require("./avatarEmbedPoster");
Object.defineProperty(exports, "avatarEmbedPoster", { enumerable: true, get: function () { return avatarEmbedPoster_1.avatarEmbedPoster; } });
Object.defineProperty(exports, "evictAvatarPoster", { enumerable: true, get: function () { return avatarEmbedPoster_1.evictAvatarPoster; } });
const mediaDelivery_1 = require("./mediaDelivery");
var publicAvatarDirectory_1 = require("./publicAvatarDirectory");
Object.defineProperty(exports, "getPublicAvatars", { enumerable: true, get: function () { return publicAvatarDirectory_1.getPublicAvatars; } });
Object.defineProperty(exports, "notifyPublicAvatarChange", { enumerable: true, get: function () { return publicAvatarDirectory_1.notifyPublicAvatarChange; } });
var ownerAvatarListIndex_1 = require("./ownerAvatarListIndex");
Object.defineProperty(exports, "indexOwnerAvatarList", { enumerable: true, get: function () { return ownerAvatarListIndex_1.indexOwnerAvatarList; } });
Object.defineProperty(exports, "prepareOwnerAvatarList", { enumerable: true, get: function () { return ownerAvatarListIndex_1.prepareOwnerAvatarList; } });
var avatarCommunity_1 = require("./avatarCommunity");
Object.defineProperty(exports, "avatarCommunity", { enumerable: true, get: function () { return avatarCommunity_1.avatarCommunity; } });
Object.defineProperty(exports, "getEmbedComments", { enumerable: true, get: function () { return avatarCommunity_1.getEmbedComments; } });
var momentAvatarLabels_1 = require("./momentAvatarLabels");
Object.defineProperty(exports, "getMomentAvatarLabels", { enumerable: true, get: function () { return momentAvatarLabels_1.getMomentAvatarLabels; } });
__exportStar(require("./memoryApi"), exports);
__exportStar(require("./avatarMemoryFiles"), exports);
var avatarProfileIndex_1 = require("./avatarProfileIndex");
Object.defineProperty(exports, "syncAvatarProfileKnowledge", { enumerable: true, get: function () { return avatarProfileIndex_1.syncAvatarProfileKnowledge; } });
__exportStar(require("./factReview"), exports);
__exportStar(require("./providerMedia"), exports);
__exportStar(require("./stripeCheckout"), exports);
var storageSubscription_1 = require("./storageSubscription");
Object.defineProperty(exports, "manageStorageSubscription", { enumerable: true, get: function () { return storageSubscription_1.manageStorageSubscription; } });
var ownerStorage_1 = require("./ownerStorage");
Object.defineProperty(exports, "reserveOwnerStorage", { enumerable: true, get: function () { return ownerStorage_1.reserveOwnerStorage; } });
Object.defineProperty(exports, "ownerObjectFinalized", { enumerable: true, get: function () { return ownerStorage_1.ownerObjectFinalized; } });
Object.defineProperty(exports, "ownerObjectDeleted", { enumerable: true, get: function () { return ownerStorage_1.ownerObjectDeleted; } });
var galleryStorage_1 = require("./galleryStorage");
Object.defineProperty(exports, "manageGalleryStorage", { enumerable: true, get: function () { return galleryStorage_1.manageGalleryStorage; } });
const galleryStorage_2 = require("./galleryStorage");
__exportStar(require("./invoiceGenerator"), exports);
var mediaCheckout_1 = require("./mediaCheckout");
Object.defineProperty(exports, "cancelMediaCheckout", { enumerable: true, get: function () { return mediaCheckout_1.cancelMediaCheckout; } });
Object.defineProperty(exports, "copyMediaToMoments", { enumerable: true, get: function () { return mediaCheckout_1.copyMediaToMoments; } });
Object.defineProperty(exports, "createMediaCheckoutSession", { enumerable: true, get: function () { return mediaCheckout_1.createMediaCheckoutSession; } });
Object.defineProperty(exports, "handleMediaPurchaseWebhook", { enumerable: true, get: function () { return mediaCheckout_1.handleMediaPurchaseWebhook; } });
Object.defineProperty(exports, "mediaCheckoutWebhook", { enumerable: true, get: function () { return mediaCheckout_1.mediaCheckoutWebhook; } });
Object.defineProperty(exports, "verifyMediaCheckoutReturn", { enumerable: true, get: function () { return mediaCheckout_1.verifyMediaCheckoutReturn; } });
__exportStar(require("./stripeConnect"), exports);
var sellerWithdrawal_1 = require("./sellerWithdrawal");
Object.defineProperty(exports, "sellerWithdrawal", { enumerable: true, get: function () { return sellerWithdrawal_1.sellerWithdrawal; } });
Object.defineProperty(exports, "reconcileSellerWithdrawals", { enumerable: true, get: function () { return sellerWithdrawal_1.reconcileSellerWithdrawals; } });
var mediaConnectSettlement_1 = require("./mediaConnectSettlement");
Object.defineProperty(exports, "settleMediaConnectSale", { enumerable: true, get: function () { return mediaConnectSettlement_1.settleMediaConnectSale; } });
Object.defineProperty(exports, "retryMediaConnectSales", { enumerable: true, get: function () { return mediaConnectSettlement_1.retryMediaConnectSales; } });
var mediaSellerTax_1 = require("./mediaSellerTax");
Object.defineProperty(exports, "reconcileMediaSellerTaxRefund", { enumerable: true, get: function () { return mediaSellerTax_1.reconcileMediaSellerTaxRefund; } });
__exportStar(require("./paymentMethods"), exports);
__exportStar(require("./mediaPurchase"), exports);
var circles_1 = require("./circles");
Object.defineProperty(exports, "circleAction", { enumerable: true, get: function () { return circles_1.circleAction; } });
var fanVideos_1 = require("./fanVideos");
Object.defineProperty(exports, "fanVideoAction", { enumerable: true, get: function () { return fanVideos_1.fanVideoAction; } });
Object.defineProperty(exports, "expireFanVideos", { enumerable: true, get: function () { return fanVideos_1.expireFanVideos; } });
var ghostLabels_1 = require("./ghostLabels");
Object.defineProperty(exports, "ghostLabelAction", { enumerable: true, get: function () { return ghostLabels_1.ghostLabelAction; } });
Object.defineProperty(exports, "ghostRelease", { enumerable: true, get: function () { return ghostLabels_1.ghostRelease; } });
var ghostCash_1 = require("./ghostCash");
Object.defineProperty(exports, "ghostCashCheckout", { enumerable: true, get: function () { return ghostCash_1.ghostCashCheckout; } });
Object.defineProperty(exports, "reconcileGhostCash", { enumerable: true, get: function () { return ghostCash_1.reconcileGhostCash; } });
var ghostWallet_1 = require("./ghostWallet");
Object.defineProperty(exports, "ghostCreditOverview", { enumerable: true, get: function () { return ghostWallet_1.ghostCreditOverview; } });
var ghostAvatarShare_1 = require("./ghostAvatarShare");
Object.defineProperty(exports, "ghostAvatarShare", { enumerable: true, get: function () { return ghostAvatarShare_1.ghostAvatarShare; } });
var avatarSharePage_1 = require("./avatarSharePage");
Object.defineProperty(exports, "avatarSharePage", { enumerable: true, get: function () { return avatarSharePage_1.avatarSharePage; } });
var avatarShareImage_1 = require("./avatarShareImage");
Object.defineProperty(exports, "prepareAvatarShareImage", { enumerable: true, get: function () { return avatarShareImage_1.prepareAvatarShareImage; } });
var timelineAds_1 = require("./timelineAds");
Object.defineProperty(exports, "timelineAdAction", { enumerable: true, get: function () { return timelineAds_1.timelineAdAction; } });
Object.defineProperty(exports, "closeTimelineAds", { enumerable: true, get: function () { return timelineAds_1.closeTimelineAds; } });
var campaignCart_1 = require("./campaignCart");
Object.defineProperty(exports, "campaignMediaCheckout", { enumerable: true, get: function () { return campaignCart_1.campaignMediaCheckout; } });
var campaignDownloads_1 = require("./campaignDownloads");
Object.defineProperty(exports, "campaignMediaDownload", { enumerable: true, get: function () { return campaignDownloads_1.campaignMediaDownload; } });
var purchaseConfirmation_1 = require("./purchaseConfirmation");
Object.defineProperty(exports, "sendPurchaseConfirmation", { enumerable: true, get: function () { return purchaseConfirmation_1.sendPurchaseConfirmation; } });
Object.defineProperty(exports, "retryPurchaseConfirmations", { enumerable: true, get: function () { return purchaseConfirmation_1.retryPurchaseConfirmations; } });
var mediaCreditStaging_1 = require("./mediaCreditStaging");
Object.defineProperty(exports, "onCreditMediaStageExpired", { enumerable: true, get: function () { return mediaCreditStaging_1.onCreditMediaStageExpired; } });
var mediaTimeline_1 = require("./mediaTimeline");
Object.defineProperty(exports, "getMediaTimelineOffers", { enumerable: true, get: function () { return mediaTimeline_1.getMediaTimelineOffers; } });
var imageThumbnail_1 = require("./imageThumbnail");
Object.defineProperty(exports, "imageThumbnail", { enumerable: true, get: function () { return imageThumbnail_1.imageThumbnail; } });
var mediaOfferPreview_1 = require("./mediaOfferPreview");
Object.defineProperty(exports, "getMediaOfferPreview", { enumerable: true, get: function () { return mediaOfferPreview_1.getMediaOfferPreview; } });
var videoPreviewJobs_1 = require("./videoPreviewJobs");
Object.defineProperty(exports, "queueVideoPreview", { enumerable: true, get: function () { return videoPreviewJobs_1.queueVideoPreview; } });
Object.defineProperty(exports, "queueReplacedVideoObject", { enumerable: true, get: function () { return videoPreviewJobs_1.queueReplacedVideoObject; } });
Object.defineProperty(exports, "generateVideoPreview", { enumerable: true, get: function () { return videoPreviewJobs_1.generateVideoPreview; } });
Object.defineProperty(exports, "backfillVideoPreviews", { enumerable: true, get: function () { return videoPreviewJobs_1.backfillVideoPreviews; } });
// Entfernt: Social-APIs (Instagram/Facebook) und serverseitige Social-Caches.
// Wir arbeiten ausschließlich mit clientseitigen Embeds (blockquote + embed.js).
// export * from './social';
// export * from './social_oauth';
// export * from './social_oauth_facebook';
__exportStar(require("./tiktok_prefetch"), exports);
__exportStar(require("./instagram_thumb"), exports);
__exportStar(require("./x_thumb"), exports);
__exportStar(require("./linkedin_thumb"), exports);
// Admin init (falls notwendig)
if (!admin.apps.length) {
    try {
        admin.initializeApp();
    }
    catch (_) { }
}
// CORS für Cross-Origin Requests
const corsHandler = (0, cors_1.default)({ origin: true });
/**
 * Haupt-Cloud Function für Live-Video-Generierung
 * HTTP-Trigger für optimale Streaming-Kontrolle
 */
exports.generateLiveVideo = functions
    .region('us-central1')
    .runWith({
    timeoutSeconds: 540, // 9 Minuten für komplexe Video-Generierung
    memory: '2GB', // Mehr RAM für Vertex AI
    secrets: [],
})
    .https
    .onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
        try {
            console.log('=== Live Video Generation Request ===');
            console.log('Method:', req.method);
            // Nur POST Requests erlauben
            if (req.method !== 'POST') {
                res.status(405).json({ error: 'Nur POST Requests erlaubt' });
                return;
            }
            if (!await (0, avatarHttpAccess_1.authorizedMaintenance)(req, res))
                return;
            const { text } = req.body || {};
            if (typeof text !== 'string' || !(0, textToSpeech_1.validateTextLength)(text).isValid) {
                res.status(400).json({ error: 'Text ist erforderlich' });
                return;
            }
            console.log('Live video input length:', text.length);
            // Konfiguration laden
            const config = await (0, config_1.getConfig)();
            // Schritt 1: Text-to-Speech mit Custom Voice
            console.log('Schritt 1: Generiere Audio mit Custom Voice...');
            const ttsResponse = await (0, textToSpeech_1.generateSpeech)({
                text: text,
                languageCode: 'de-DE',
                ssmlGender: 'NEUTRAL',
            });
            console.log(`Audio generiert: ${ttsResponse.audioContent.length} Bytes`);
            // Vertex AI Pfad für Video-Generierung
            console.log('Starte Vertex AI Video-Generierung...');
            // Schritt 2: Video-Lippensynchronisation mit Vertex AI
            console.log('Schritt 2: Starte Video-Lippensynchronisation...');
            const videoRequest = {
                audioBuffer: ttsResponse.audioContent,
                referenceVideoUrl: config.referenceVideoUrl,
                text: text,
                audioConfig: ttsResponse.audioConfig,
            };
            // Request validieren
            const validation = (0, vertexAI_1.validateVideoRequest)(videoRequest);
            if (!validation.isValid) {
                res.status(400).json({ error: validation.message });
                return;
            }
            const videoResponse = await (0, vertexAI_1.generateLipsyncVideo)(videoRequest);
            // Schritt 3: Live-Streaming an Client
            console.log('Schritt 3: Starte Live-Streaming...');
            // HTTP Headers für Video-Streaming setzen
            res.setHeader('Content-Type', videoResponse.contentType);
            res.setHeader('Cache-Control', 'no-cache');
            res.setHeader('Connection', 'keep-alive');
            res.setHeader('Transfer-Encoding', 'chunked');
            res.setHeader('X-Video-Metadata', JSON.stringify(videoResponse.metadata));
            // Status 200 für Streaming-Start
            res.status(200);
            // Stream directly. No persistent copy of maintenance requests.
            videoResponse.videoStream.pipe(res, { end: false });
            videoResponse.videoStream.on('end', () => {
                console.log('Video-Stream beendet');
                res.end();
            });
            videoResponse.videoStream.on('error', () => {
                console.error('Stream-Fehler');
                if (!res.headersSent) {
                    res.status(500).json({ error: 'Stream-Fehler aufgetreten' });
                }
                else {
                    res.end();
                }
            });
            // Client-Disconnect Handling
            req.on('close', () => {
                console.log('Client hat Verbindung getrennt');
                if (videoResponse.videoStream.destroy) {
                    videoResponse.videoStream.destroy();
                }
            });
        }
        catch (error) {
            console.error('generateLiveVideo fehlgeschlagen');
            if (!res.headersSent) {
                res.status(500).json({
                    error: 'Interner Server-Fehler',
                    details: 'Videoerstellung fehlgeschlagen'
                });
            }
        }
    });
});
var preparedContent_1 = require("./preparedContent");
Object.defineProperty(exports, "avatarPreparedContent", { enumerable: true, get: function () { return preparedContent_1.avatarPreparedContent; } });
var promotions_1 = require("./promotions");
Object.defineProperty(exports, "promotionAction", { enumerable: true, get: function () { return promotions_1.promotionAction; } });
var chatAds_1 = require("./chatAds");
Object.defineProperty(exports, "chatAdPlacement", { enumerable: true, get: function () { return chatAds_1.chatAdPlacement; } });
var gravityChatAd_1 = require("./gravityChatAd");
Object.defineProperty(exports, "gravityChatAd", { enumerable: true, get: function () { return gravityChatAd_1.gravityChatAd; } });
var campaignInvitationChanges_1 = require("./campaignInvitationChanges");
Object.defineProperty(exports, "notifyCampaignInvitationChange", { enumerable: true, get: function () { return campaignInvitationChanges_1.notifyCampaignInvitationChange; } });
Object.defineProperty(exports, "notifyCampaignConsentChange", { enumerable: true, get: function () { return campaignInvitationChanges_1.notifyCampaignConsentChange; } });
var campaignDiscovery_1 = require("./campaignDiscovery");
Object.defineProperty(exports, "suggestCampaignCandidates", { enumerable: true, get: function () { return campaignDiscovery_1.suggestCampaignCandidates; } });
var adConnections_1 = require("./adConnections");
Object.defineProperty(exports, "manageAdConnections", { enumerable: true, get: function () { return adConnections_1.manageAdConnections; } });
var campaignDelivery_1 = require("./campaignDelivery");
Object.defineProperty(exports, "campaignWithdrawal", { enumerable: true, get: function () { return campaignDelivery_1.campaignWithdrawal; } });
Object.defineProperty(exports, "processPromotionCampaigns", { enumerable: true, get: function () { return campaignDelivery_1.processPromotionCampaigns; } });
Object.defineProperty(exports, "paidPromotion", { enumerable: true, get: function () { return campaignDelivery_1.paidPromotion; } });
Object.defineProperty(exports, "startCampaignAdBooking", { enumerable: true, get: function () { return campaignDelivery_1.startCampaignAdBooking; } });
Object.defineProperty(exports, "retryCampaignAdBookings", { enumerable: true, get: function () { return campaignDelivery_1.retryCampaignAdBookings; } });
var preparedAnswerIndex_1 = require("./preparedAnswerIndex");
Object.defineProperty(exports, "syncPreparedAnswer", { enumerable: true, get: function () { return preparedAnswerIndex_1.syncPreparedAnswer; } });
Object.defineProperty(exports, "preparedChatContext", { enumerable: true, get: function () { return preparedAnswerIndex_1.preparedChatContext; } });
// Spiegelung: invoiceAnchors → Transaktion (verhindert UI‑Flackern und doppelte Reads)
// Entfernt: Spiegelung aus einer separaten Collection. Anchordaten liegen direkt unter
// users/{userId}/transactions/{txId}.invoiceAnchors
/**
 * Health Check Endpoint
 */
exports.healthCheck = functions
    .region('us-central1')
    .https
    .onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
        try {
            const config = await (0, config_1.getConfig)();
            res.status(200).json({
                status: 'healthy',
                timestamp: new Date().toISOString(),
                config: {
                    projectId: config.projectId,
                    location: config.location,
                    hasCustomVoice: config.customVoiceName !== 'default-voice',
                    hasReferenceVideo: config.referenceVideoUrl.includes('gs://'),
                },
            });
        }
        catch (error) {
            res.status(500).json({
                status: 'unhealthy',
                error: 'Service unavailable',
            });
        }
    });
});
/**
 * Test Endpoint für TTS (ohne Video)
 */
exports.testTTS = functions
    .region('us-central1')
    .runWith({ secrets: ['ELEVENLABS_API_KEY', 'ELEVEN_VOICE_ID', 'ELEVEN_TTS_MODEL'] })
    .https
    .onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
        var _a, _b, _c, _d, _e, _f, _g, _h;
        try {
            if (req.method !== 'POST') {
                res.status(405).json({ error: 'Nur POST Requests erlaubt' });
                return;
            }
            if (!(0, chatCapabilities_1.liveVoiceChat)()) {
                res.sendStatus(404);
                return;
            }
            const caller = await (0, avatarHttpAccess_1.verifiedToken)(req, res);
            if (!caller)
                return;
            if (caller.firebase.sign_in_provider === 'anonymous') {
                res.sendStatus(403);
                return;
            }
            const { text, voiceId, modelId, stability, similarity } = req.body || {};
            if (typeof text !== 'string' || !(0, textToSpeech_1.validateTextLength)(text).isValid) {
                res.status(400).json({ error: 'Text ist erforderlich' });
                return;
            }
            const maintenance = !((_a = req.body) === null || _a === void 0 ? void 0 : _a.avatar_id) && !((_b = req.body) === null || _b === void 0 ? void 0 : _b.avatarId);
            if (maintenance && !await (0, avatarHttpAccess_1.authorizedMaintenance)(req, res))
                return;
            const selection = await (0, liveSpeech_1.speechAccess)(caller.uid, {
                ...req.body, voice_id: (_e = (_d = (_c = req.body) === null || _c === void 0 ? void 0 : _c.voice_id) !== null && _d !== void 0 ? _d : voiceId) !== null && _e !== void 0 ? _e : (((_f = req.body) === null || _f === void 0 ? void 0 : _f.avatarId) || ((_g = req.body) === null || _g === void 0 ? void 0 : _g.avatar_id) ? null : process.env.ELEVEN_VOICE_ID || '21m00Tcm4TlvDq8ikWAM'),
            }, 'audio', maintenance).catch(() => null);
            if (!(selection === null || selection === void 0 ? void 0 : selection.voice_id)) {
                res.sendStatus(403);
                return;
            }
            // 1) ElevenLabs bevorzugen, falls Key vorhanden
            const elevenKey = (_h = process.env.ELEVENLABS_API_KEY) === null || _h === void 0 ? void 0 : _h.trim();
            if (elevenKey) {
                const effectiveVoiceId = selection.voice_id;
                const effectiveModelId = (typeof modelId === 'string' && modelId.trim().length > 0)
                    ? modelId.trim()
                    : (process.env.ELEVEN_TTS_MODEL || 'eleven_multilingual_v2');
                const effStability = Number.isFinite(parseFloat(stability))
                    ? parseFloat(stability)
                    : parseFloat(process.env.ELEVEN_STABILITY || '0.5');
                const effSimilarity = Number.isFinite(parseFloat(similarity))
                    ? parseFloat(similarity)
                    : parseFloat(process.env.ELEVEN_SIMILARITY || '0.75');
                const r = await globalThis.fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(effectiveVoiceId)}`, {
                    method: 'POST', redirect: 'error',
                    headers: {
                        'xi-api-key': elevenKey,
                        'Content-Type': 'application/json',
                        'Accept': 'audio/mpeg',
                    },
                    body: JSON.stringify({
                        text,
                        model_id: effectiveModelId,
                        voice_settings: { stability: effStability, similarity_boost: effSimilarity },
                    }),
                });
                const buf = await (0, liveSpeech_1.speechAudio)(r);
                if (buf) {
                    res.setHeader('Content-Type', 'audio/mpeg');
                    res.setHeader('Content-Length', buf.length.toString());
                    res.send(buf);
                    return;
                }
            }
            // 2) Fallback: Google TTS
            const ttsResponse = await (0, textToSpeech_1.generateSpeech)({ text, languageCode: 'de-DE', audioEncoding: 'MP3' });
            res.setHeader('Content-Type', 'audio/mpeg');
            res.setHeader('Content-Length', ttsResponse.audioContent.length.toString());
            res.send(ttsResponse.audioContent);
        }
        catch (error) {
            res.status(500).json({ error: 'TTS Fehler' });
        }
    });
});
// Produktiver Alias: gleicher Handler wie testTTS, aber unter dem Namen "tts"
exports.tts = exports.testTTS;
// Uploads and Firestore pointer updates are separate commits. Even an unlisted
// thumbnail may belong to a pending upload, a playlist or an older purchase.
async function runCleanerForAvatar(avatarId) {
    const avatar = admin.firestore().collection('avatars').doc(avatarId);
    const rows = await (0, mediaMaintenance_1.mediaDocuments)(avatar);
    const fixedDocumentThumbs = await (0, mediaMaintenance_1.repairDocumentThumbs)(avatar, admin.storage().bucket(), rows);
    return { deletedFiles: 0, fixedDocumentThumbs, mediaCount: rows.length };
}
exports.cleanStorageAndFixDocThumbs = functions
    .region('us-central1')
    .runWith({ timeoutSeconds: 540, memory: '1GB' })
    .https.onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
        if (!await (0, avatarHttpAccess_1.authorizedMaintenance)(req, res))
            return;
        try {
            const avatarId = (req.query.avatarId || '').trim();
            if (!avatarId) {
                res.status(400).json({ error: 'avatarId fehlt' });
                return;
            }
            const out = await runCleanerForAvatar(avatarId);
            res.status(200).json(out);
        }
        catch (e) {
            console.error('Cleaner error');
            res.status(500).json({ error: 'Cleaning failed' });
        }
    });
});
var weeklyMediaMaintenance_1 = require("./weeklyMediaMaintenance");
Object.defineProperty(exports, "scheduledStorageClean", { enumerable: true, get: function () { return weeklyMediaMaintenance_1.scheduledStorageClean; } });
Object.defineProperty(exports, "advanceWeeklyMediaMaintenance", { enumerable: true, get: function () { return weeklyMediaMaintenance_1.advanceWeeklyMediaMaintenance; } });
Object.defineProperty(exports, "retryWeeklyMediaMaintenance", { enumerable: true, get: function () { return weeklyMediaMaintenance_1.retryWeeklyMediaMaintenance; } });
// Manual trigger for all avatars (one-off)
exports.cleanAllAvatarsNow = functions
    .region('us-central1')
    .runWith({ timeoutSeconds: 540, memory: '1GB' })
    .https.onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
        if (!await (0, avatarHttpAccess_1.authorizedMaintenance)(req, res))
            return;
        try {
            const db = admin.firestore();
            const avatars = await db.collection('avatars').select('id').get();
            const results = [];
            for (const doc of avatars.docs) {
                const r = await runCleanerForAvatar(doc.id);
                results.push({ avatarId: doc.id, ...r });
            }
            res.status(200).json({ results });
        }
        catch (e) {
            res.status(500).json({ error: (e === null || e === void 0 ? void 0 : e.message) || 'unknown' });
        }
    });
});
async function runBackfillThumbsForAvatar(avatarId) {
    const avatar = admin.firestore().collection('avatars').doc(avatarId);
    const rows = await (0, mediaMaintenance_1.mediaDocuments)(avatar);
    const bucket = admin.storage().bucket();
    let updated = await (0, mediaMaintenance_1.repairDocumentThumbs)(avatar, bucket, rows);
    for (const row of rows) {
        if (await (0, mediaMaintenance_1.repairImageThumbnail)(row, bucket))
            updated++;
    }
    return { updatedThumbs: updated, mediaCount: rows.length };
}
exports.backfillThumbsAllAvatars = functions
    .region('us-central1')
    .runWith({ timeoutSeconds: 540, memory: '1GB' })
    .https.onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
        if (!await (0, avatarHttpAccess_1.authorizedMaintenance)(req, res))
            return;
        try {
            const db = admin.firestore();
            const avatars = await db.collection('avatars').select('id').get();
            const results = [];
            for (const doc of avatars.docs) {
                const r = await runBackfillThumbsForAvatar(doc.id);
                results.push({ avatarId: doc.id, ...r });
            }
            res.status(200).json({ results });
        }
        catch (e) {
            res.status(500).json({ error: (e === null || e === void 0 ? void 0 : e.message) || 'unknown' });
        }
    });
});
// Backfill: setzt fehlende Audio-Thumbs (Platzhalter: nutzt Audio-URL als thumbUrl)
async function runBackfillAudioThumbsForAvatar(avatarId) {
    const db = admin.firestore();
    const snap = await db.collection('avatars').doc(avatarId).collection('audios').get();
    let updated = 0;
    for (const d of snap.docs) {
        const m = d.data();
        const has = typeof m.thumbUrl === 'string' && m.thumbUrl.length > 0;
        if (!has && typeof m.url === 'string' && m.url.length > 0) {
            if (await (0, audioWaveform_1.applyAudioThumbnail)(d, m.url, 16 / 9))
                updated++;
        }
    }
    return { updatedAudioThumbs: updated, audioCount: snap.size };
}
exports.backfillAudioThumbsAllAvatars = functions
    .region('us-central1')
    .runWith({ timeoutSeconds: 540, memory: '1GB' })
    .https.onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
        if (!await (0, avatarHttpAccess_1.authorizedMaintenance)(req, res))
            return;
        try {
            const db = admin.firestore();
            const avatars = await db.collection('avatars').select('id').get();
            const results = [];
            for (const doc of avatars.docs) {
                const r = await runBackfillAudioThumbsForAvatar(doc.id);
                results.push({ avatarId: doc.id, ...r });
            }
            res.status(200).json({ results });
        }
        catch (e) {
            res.status(500).json({ error: (e === null || e === void 0 ? void 0 : e.message) || 'unknown' });
        }
    });
});
exports.backfillAudioWaveforms = functions
    .region('us-central1')
    .runWith({ timeoutSeconds: 540, memory: '2GB' })
    .https.onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
        if (!await (0, avatarHttpAccess_1.authorizedMaintenance)(req, res))
            return;
        try {
            const avatarId = (req.query.avatarId || '').trim();
            if (!avatarId) {
                res.status(400).json({ error: 'avatarId fehlt' });
                return;
            }
            const db = admin.firestore();
            const qs = await db.collection('avatars').doc(avatarId).collection('audios').get();
            let created = 0;
            for (const d of qs.docs) {
                const m = d.data();
                if (!m || !m.url)
                    continue;
                const has = typeof m.thumbUrl === 'string' && m.thumbUrl.length > 0;
                if (has && m.thumbUrl !== m.url)
                    continue;
                try {
                    if (await (0, audioWaveform_1.createAudioWaveform)(d))
                        created++;
                }
                catch (_a) {
                    console.warn('waveform fail');
                }
            }
            res.status(200).json({ avatarId, created, total: qs.size });
        }
        catch (e) {
            res.status(500).json({ error: (e === null || e === void 0 ? void 0 : e.message) || 'unknown' });
        }
    });
});
// The decoded frame already has the display rotation applied. The bundled
// encoder does not ship ffprobe, and an unknown ratio must never become 16:9.
async function decodePoster(src, framePath) {
    for (const seconds of [2, 0]) {
        try {
            await new Promise((resolve, reject) => {
                fluent_ffmpeg_1.default(src).seekInput(seconds).frames(1)
                    .on('end', () => resolve()).on('error', reject).save(framePath);
            });
            const { width, height } = await (0, sharp_1.default)(framePath).metadata();
            if (width && height)
                return { width, height };
        }
        catch (error) {
            if (!seconds)
                throw error;
        }
    }
    throw Error('Missing video frame');
}
// Video: Thumb aus erstem Frame generieren, wenn nicht vorhanden
async function createVideoThumbFromFirstFrame(snapshot) {
    const bucket = admin.storage().bucket();
    if (!(0, mediaMaintenance_1.needsVideoPoster)(snapshot, bucket.name))
        return false;
    const avatarId = snapshot.ref.parent.parent.id;
    const mediaId = snapshot.id;
    const videoUrl = snapshot.get('url');
    if (ffmpeg_static_1.default)
        fluent_ffmpeg_1.default.setFfmpegPath(ffmpeg_static_1.default);
    const tmpDir = os.tmpdir();
    const random = (0, crypto_1.randomUUID)();
    // Dateiendung aus der Video-URL ermitteln, damit FFmpeg bei .mov / .webm
    // den Container korrekt erkennt. Fallback: .mp4
    let ext = '.mp4';
    try {
        const urlObj = new URL(videoUrl);
        const pathname = urlObj.pathname;
        const candidate = path.extname(pathname);
        if (candidate) {
            ext = candidate.toLowerCase();
        }
    }
    catch (_a) {
        // Ignorieren – Fallback .mp4
    }
    const src = path.join(tmpDir, `${mediaId}_${random}${ext}`);
    const selectedFrame = path.join(tmpDir, `${mediaId}_${random}_thumb.jpg`);
    const dest = `avatars/${avatarId}/videos/thumbs/${mediaId}_${random}.jpg`;
    let thumbUrl;
    let aspectRatio;
    try {
        const res = await (0, node_fetch_1.default)(videoUrl);
        if (!res.ok || !res.body)
            throw new Error(`download video failed ${res.status}`);
        await (0, promises_1.pipeline)(res.body, fs.createWriteStream(src));
        const frame = await decodePoster(src, selectedFrame);
        aspectRatio = frame.width / frame.height;
        ({ thumbUrl } = await (0, videoPoster_1.uploadVideoPoster)(bucket, selectedFrame, dest));
    }
    finally {
        try {
            fs.unlinkSync(src);
        }
        catch (_b) { }
        try {
            fs.unlinkSync(selectedFrame);
        }
        catch (_c) { }
    }
    const attached = await (0, mediaMaintenance_1.attachVideoPoster)(snapshot, thumbUrl, aspectRatio, bucket.name);
    if (!attached)
        await bucket.file(dest).delete({ ignoreNotFound: true });
    return attached;
}
// DEPRECATED: Alte Storage-Triggers entfernt (ersetzt durch Firestore-Triggers)
// Grund: Doppelte Thumb-Generierung vermeiden
// Direct Storage deletes can also leave thumbnails behind in older profiles.
exports.onMediaObjectDelete = functionsStorage.onObjectDeleted({ region: 'us-central1', retry: true }, async (event) => {
    const name = event.data.name;
    const parts = name.split('/');
    if (parts.length === 4 && parts[0] === 'avatars' && parts[1]) {
        await (0, mediaDeletion_1.cleanupDeletedObject)(admin.firestore().collection('avatars').doc(parts[1]), admin.storage().bucket(event.data.bucket), name, Date.parse(event.time));
    }
    if (event.data.generation && /^(avatars\/[^/]+\/(?:images\/|videos\/|audios?\/|avatar_)|users\/[^/]+\/uploads\/|mediaOfferPreviews\/)/.test(name)) {
        await (0, mediaDelivery_1.evictMedia)(name, String(event.data.generation));
    }
});
function isMediaCollection(collectionId) {
    return ['images', 'videos', 'documents', 'audios'].includes(collectionId);
}
exports.onMediaCreateSetAvatarImage = functions
    .region('us-central1')
    .firestore.document('avatars/{avatarId}/{collectionId}/{mediaId}')
    .onCreate(async (snap, ctx) => {
    try {
        const collectionId = ctx.params.collectionId;
        if (collectionId !== 'images')
            return;
        const avatarId = ctx.params.avatarId;
        const createdUrl = snap.get('url');
        if (typeof createdUrl !== 'string' || !createdUrl)
            return;
        const avatar = await admin.firestore().collection('avatars').doc(avatarId).get();
        await (0, mediaMaintenance_1.restoreSelectedProfileCover)(avatar, admin.storage().bucket(), createdUrl);
    }
    catch (e) {
        console.warn('onMediaCreateSetAvatarImage error');
    }
});
// Firestore Trigger: Bei Audio-Upload fehlende thumbUrl sofort setzen (Platzhalter: url)
exports.onMediaCreateSetAudioThumb = functions
    .region('us-central1')
    .runWith({ memory: '1GB', timeoutSeconds: 120 })
    .firestore.document('avatars/{avatarId}/{collectionId}/{mediaId}')
    .onCreate(async (snap, ctx) => {
    try {
        const collectionId = ctx.params.collectionId;
        if (collectionId !== 'audios')
            return;
        const data = snap.data();
        if (!data)
            return;
        const url = data.url;
        if (!url || url.length === 0)
            return;
        // Erzeuge echte Waveform sofort
        try {
            if (!(await (0, audioWaveform_1.createAudioWaveform)(snap)))
                await (0, audioWaveform_1.applyAudioThumbnail)(snap, url, 16 / 9);
        }
        catch (e) {
            console.error('Audio waveform generation failed');
            // Fallback: setze zumindest die Audio-URL als Thumb
            await (0, audioWaveform_1.applyAudioThumbnail)(snap, url, 16 / 9);
        }
    }
    catch (e) {
        console.error('onMediaCreateSetAudioThumb error');
    }
});
// Firestore Trigger: Bei Image-Upload erstelle Thumb (9:16 oder 16:9 zugeschnitten)
exports.onMediaCreateSetImageThumb = functions
    .region('us-central1')
    .firestore.document('avatars/{avatarId}/{collectionId}/{mediaId}')
    .onCreate(async (snap, ctx) => {
    try {
        const collectionId = ctx.params.collectionId;
        if (collectionId !== 'images')
            return;
        await (0, mediaMaintenance_1.repairImageThumbnail)(snap, admin.storage().bucket());
    }
    catch (e) {
        console.warn('onMediaCreateSetImageThumb error');
    }
});
// Firestore Trigger: Bei Video-Upload versuche vorhandenes Storage-Thumb zu setzen
exports.onMediaCreateSetVideoThumb = functions
    .region('us-central1')
    .runWith({ timeoutSeconds: 180, memory: '1GB' })
    .firestore.document('avatars/{avatarId}/{collectionId}/{mediaId}')
    .onCreate(async (snap, ctx) => {
    var _a;
    try {
        if (ctx.params.collectionId === 'videos')
            await createVideoThumbFromFirstFrame(snap);
    }
    catch (e) {
        console.warn('onMediaCreateSetVideoThumb error', { code: (_a = e === null || e === void 0 ? void 0 : e.code) !== null && _a !== void 0 ? _a : 'internal' });
    }
});
exports.onProfileVideoSourceChanged = functions.region('us-central1')
    .runWith({ timeoutSeconds: 180, memory: '1GB' })
    .firestore.document('avatars/{avatarId}/videos/{mediaId}')
    .onUpdate(async (change) => {
    const url = change.after.get('url');
    if (url && url !== change.before.get('url')) {
        await createVideoThumbFromFirstFrame(change.after);
    }
});
// Firestore Trigger: Bei Document-Upload erstelle Platzhalter-Thumb (wird später vom Client überschrieben)
exports.onMediaCreateSetDocumentThumb = functions
    .region('us-central1')
    .firestore.document('avatars/{avatarId}/{collectionId}/{mediaId}')
    .onCreate(async (snap, ctx) => {
    try {
        const collectionId = ctx.params.collectionId;
        if (collectionId !== 'documents')
            return;
        const data = snap.data();
        if (!data)
            return;
        if (data.thumbUrl)
            return; // bereits gesetzt
        // NEU: Für neue Dokumente NICHTS tun - User croppt manuell!
        // Cloud Function soll NICHT automatisch alte Thumbnails suchen und setzen.
        console.log(`⏳ Document thumb will be generated by client after manual crop`);
    }
    catch (e) {
        console.warn('onMediaCreateSetDocumentThumb error');
    }
});
// Backfill: Korrigiere aspectRatio für alle Videos basierend auf echten Dimensionen
exports.fixVideoAspectRatios = functions
    .region('us-central1')
    .runWith({ timeoutSeconds: 540, memory: '2GB' })
    .https.onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
        if (!await (0, avatarHttpAccess_1.authorizedMaintenance)(req, res))
            return;
        try {
            if (ffmpeg_static_1.default)
                fluent_ffmpeg_1.default.setFfmpegPath(ffmpeg_static_1.default);
            const db = admin.firestore();
            const avatars = await db.collection('avatars').get();
            const results = [];
            for (const avatarDoc of avatars.docs) {
                const avatarId = avatarDoc.id;
                const mediaSnap = await db.collection('avatars').doc(avatarId)
                    .collection('videos')
                    .get();
                for (const mediaDoc of mediaSnap.docs) {
                    const data = mediaDoc.data();
                    const mediaId = mediaDoc.id;
                    const videoUrl = data.url;
                    if (!videoUrl) {
                        results.push({ avatarId, mediaId, status: 'no_url' });
                        continue;
                    }
                    const src = path.join(os.tmpdir(), `${(0, crypto_1.randomUUID)()}_fix.mp4`);
                    try {
                        // Download Video temporär
                        const res = await node_fetch_1.default(videoUrl);
                        if (!res.ok) {
                            results.push({ avatarId, mediaId, status: 'download_failed' });
                            continue;
                        }
                        await (0, promises_1.pipeline)(res.body, fs.createWriteStream(src));
                        const videoStream = await decodePoster(src, src + '.jpg');
                        if ((videoStream === null || videoStream === void 0 ? void 0 : videoStream.width) && (videoStream === null || videoStream === void 0 ? void 0 : videoStream.height)) {
                            const aspectRatio = videoStream.width / videoStream.height;
                            const oldAR = data.aspectRatio;
                            if (!await (0, mediaMaintenance_1.updateUnchanged)(mediaDoc, { aspectRatio })) {
                                results.push({ avatarId, mediaId, status: 'changed' });
                                continue;
                            }
                            results.push({
                                avatarId,
                                mediaId,
                                status: 'updated',
                                oldAspectRatio: oldAR,
                                newAspectRatio: aspectRatio,
                                dimensions: `${videoStream.width}x${videoStream.height}`,
                            });
                        }
                        else {
                            results.push({ avatarId, mediaId, status: 'no_dimensions' });
                        }
                    }
                    catch (e) {
                        results.push({ avatarId, mediaId, status: 'error', error: 'Aspect ratio update failed' });
                    }
                    finally {
                        try {
                            fs.unlinkSync(src);
                        }
                        catch (_a) { }
                        try {
                            fs.unlinkSync(src + '.jpg');
                        }
                        catch (_b) { }
                    }
                }
            }
            const failed = results.filter(r => r.status === 'error').length;
            res.status(failed ? 207 : 200).json({ success: !failed, failed, results, total: results.length });
        }
        catch (e) {
            res.status(500).json({ error: 'Aspect ratio update failed' });
        }
    });
});
// 🧮 Credits für Services (Dynamics, LiveAvatar, VoiceClone) abbuchen
var sellerDisclosure_1 = require("./sellerDisclosure");
Object.defineProperty(exports, "setSellerDisclosure", { enumerable: true, get: function () { return sellerDisclosure_1.setSellerDisclosure; } });
var avatarBundleEditor_1 = require("./avatarBundleEditor");
Object.defineProperty(exports, "getAvatarBundleEditor", { enumerable: true, get: function () { return avatarBundleEditor_1.getAvatarBundleEditor; } });
Object.defineProperty(exports, "setAvatarBundle", { enumerable: true, get: function () { return avatarBundleEditor_1.setAvatarBundle; } });
var mediaMusicRights_1 = require("./mediaMusicRights");
Object.defineProperty(exports, "manageMediaMusicRights", { enumerable: true, get: function () { return mediaMusicRights_1.manageMediaMusicRights; } });
Object.defineProperty(exports, "verifyGalleryTrack", { enumerable: true, get: function () { return mediaMusicRights_1.verifyGalleryTrack; } });
var serviceCredits_1 = require("./serviceCredits");
Object.defineProperty(exports, "normalizeCreditWallet", { enumerable: true, get: function () { return serviceCredits_1.normalizeCreditWallet; } });
Object.defineProperty(exports, "spendServiceCredits", { enumerable: true, get: function () { return serviceCredits_1.spendServiceCredits; } });
var avatarTraining_1 = require("./avatarTraining");
Object.defineProperty(exports, "generateAvatarTraining", { enumerable: true, get: function () { return avatarTraining_1.generateAvatarTraining; } });
Object.defineProperty(exports, "retireAvatarVoices", { enumerable: true, get: function () { return avatarTraining_1.retireAvatarVoices; } });
Object.defineProperty(exports, "removePrivateVoiceSample", { enumerable: true, get: function () { return avatarTraining_1.removePrivateVoiceSample; } });
Object.defineProperty(exports, "cleanupPrivateVoiceSample", { enumerable: true, get: function () { return avatarTraining_1.cleanupPrivateVoiceSample; } });
var liveAvatarGeneration_1 = require("./liveAvatarGeneration");
Object.defineProperty(exports, "createPaidLiveAvatar", { enumerable: true, get: function () { return liveAvatarGeneration_1.createPaidLiveAvatar; } });
Object.defineProperty(exports, "getPaidLiveAvatarStatus", { enumerable: true, get: function () { return liveAvatarGeneration_1.getPaidLiveAvatarStatus; } });
Object.defineProperty(exports, "releaseStalledLiveAvatarPayments", { enumerable: true, get: function () { return liveAvatarGeneration_1.releaseStalledLiveAvatarPayments; } });
var avatarDeletion_1 = require("./avatarDeletion");
Object.defineProperty(exports, "deleteOwnedAvatar", { enumerable: true, get: function () { return avatarDeletion_1.deleteOwnedAvatar; } });
Object.defineProperty(exports, "prepareAccountDeletion", { enumerable: true, get: function () { return avatarDeletion_1.prepareAccountDeletion; } });
// Restore/Set avatar cover images if missing or broken
exports.restoreAvatarCovers = functions
    .region('us-central1')
    .runWith({ timeoutSeconds: 540, memory: '1GB', invoker: 'private' })
    .https.onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
        try {
            const bucket = admin.storage().bucket();
            const avatars = await admin.firestore().collection('avatars').get();
            const out = [];
            for (const doc of avatars.docs) {
                try {
                    out.push({ id: doc.id, status: await (0, mediaMaintenance_1.restoreSelectedProfileCover)(doc, bucket) });
                }
                catch (_a) {
                    out.push({ id: doc.id, status: 'failedSet' });
                }
            }
            res.status(200).json({ results: out });
        }
        catch (e) {
            res.status(500).json({ error: (e === null || e === void 0 ? void 0 : e.message) || 'unknown' });
        }
    });
});
/**
 * LLM Router: OpenAI primär (gpt-4o-mini), Gemini Fallback
 * Body: { messages: [{role:'system'|'user'|'assistant', content:string}], maxTokens?, temperature? }
 */
exports.llm = (0, https_1.onRequest)({
    region: 'us-central1',
    cors: true,
    invoker: 'public',
    secrets: ['OPENAI_API_KEY']
}, async (req, res) => {
    var _a, _b, _c, _d;
    if (req.method === 'OPTIONS') {
        res.status(204).send('');
        return;
    }
    try {
        if (req.method !== 'POST') {
            res.status(405).json({ error: 'Nur POST Requests erlaubt' });
            return;
        }
        if (!await (0, avatarHttpAccess_1.authorizedMaintenance)(req, res))
            return;
        const { messages, maxTokens, temperature } = req.body || {};
        if (!Array.isArray(messages) || !messages.length ||
            messages.some(m => !m || !['user', 'assistant', 'system'].includes(m.role) || typeof m.content !== 'string' || !m.content.trim()) ||
            messages.reduce((length, m) => length + m.content.length, 0) > 16000 ||
            (maxTokens != null && (!Number.isSafeInteger(maxTokens) || maxTokens < 1 || maxTokens > 300))) {
            res.status(400).json({ error: 'messages[] ist erforderlich' });
            return;
        }
        const openaiKey = (_a = process.env.OPENAI_API_KEY) === null || _a === void 0 ? void 0 : _a.trim();
        if (!openaiKey) {
            res.status(500).json({ error: 'OPENAI_API_KEY fehlt' });
            return;
        }
        // Native fetch statt OpenAI SDK
        const response = await (0, node_fetch_1.default)('https://api.openai.com/v1/chat/completions', {
            signal: AbortSignal.timeout(30000),
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${openaiKey}`,
            },
            body: JSON.stringify({
                model: 'gpt-4o-mini',
                messages: messages.map((m) => ({ role: m.role, content: m.content })),
                max_tokens: maxTokens || 300,
                temperature: temperature !== null && temperature !== void 0 ? temperature : 0.6,
            }),
        });
        if (!response.ok) {
            throw new Error('LLM provider request failed');
        }
        const data = await response.json();
        const answer = (((_d = (_c = (_b = data === null || data === void 0 ? void 0 : data.choices) === null || _b === void 0 ? void 0 : _b[0]) === null || _c === void 0 ? void 0 : _c.message) === null || _d === void 0 ? void 0 : _d.content) || '').trim();
        res.status(200).json({ answer });
    }
    catch (_e) {
        res.status(500).json({ error: 'LLM Fehler' });
    }
});
/**
 * Talking-Head: Jobs anlegen / Status / Callback
 * Firestore: collection 'renderJobs/{jobId}'
 */
exports.createTalkingHeadJob = functions
    .region('us-central1')
    .https.onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
        try {
            if (req.method !== 'POST') {
                res.status(405).json({ error: 'Nur POST Requests erlaubt' });
                return;
            }
            const { imageUrl, audioUrl, preset, userId, avatarId } = req.body || {};
            if (!await (0, avatarHttpAccess_1.authorizeAvatar)(req, res, userId, avatarId))
                return;
            if (!imageUrl || !audioUrl) {
                res.status(400).json({ error: 'imageUrl und audioUrl sind erforderlich' });
                return;
            }
            const db = admin.firestore();
            const doc = db.collection('renderJobs').doc();
            const jobId = doc.id;
            const job = {
                jobId,
                userId: userId || null,
                avatarId: avatarId || null,
                type: 'talking_head',
                status: 'queued',
                progress: 0,
                input: { imageUrl, audioUrl, preset: preset || '1080p30' },
                outputUrl: null,
                createdAt: admin.firestore.FieldValue.serverTimestamp(),
                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            };
            await doc.set(job);
            // Job wird direkt in Firestore gespeichert
            res.status(200).json({ jobId });
        }
        catch (error) {
            console.error('createTalkingHeadJob Fehler');
            res.status(500).json({ error: 'Job-Erstellung fehlgeschlagen' });
        }
    });
});
exports.talkingHeadStatus = functions
    .region('us-central1')
    .https.onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
        try {
            const jobId = req.query.jobId || (req.body && req.body.jobId);
            if (typeof jobId !== 'string' || !/^[a-zA-Z0-9]{20}$/.test(jobId)) {
                res.sendStatus(400);
                return;
            }
            const db = admin.firestore();
            const snap = await db.collection('renderJobs').doc(jobId).get();
            if (!snap.exists) {
                res.status(404).json({ error: 'Job nicht gefunden' });
                return;
            }
            if (!await (0, avatarHttpAccess_1.authorizeAvatar)(req, res, snap.get('userId'), snap.get('avatarId')))
                return;
            res.status(200).json(snap.data());
        }
        catch (e) {
            res.status(500).json({ error: 'Status-Fehler' });
        }
    });
});
exports.talkingHeadCallback = functions
    .region('us-central1')
    .https.onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
        try {
            if (req.method !== 'POST') {
                res.status(405).json({ error: 'Nur POST' });
                return;
            }
            const { jobId, status, progress, outputUrl, error } = req.body || {};
            if (!await (0, avatarHttpAccess_1.authorizedMaintenance)(req, res))
                return;
            if (typeof jobId !== 'string' || !/^[a-zA-Z0-9]{20}$/.test(jobId)) {
                res.sendStatus(400);
                return;
            }
            const db = admin.firestore();
            const ref = db.collection('renderJobs').doc(jobId);
            const update = { updatedAt: admin.firestore.FieldValue.serverTimestamp() };
            if (status)
                update.status = status;
            if (typeof progress === 'number')
                update.progress = progress;
            if (outputUrl)
                update.outputUrl = outputUrl;
            if (error)
                update.error = error;
            await db.runTransaction(async (tx) => {
                const job = await tx.get(ref);
                if (!job.exists || job.get('type') !== 'talking_head')
                    throw Error('Unknown render job');
                if (['completed', 'failed', 'cancelled'].includes(job.get('status')))
                    return;
                const avatar = await tx.get(db.collection('avatars').doc(job.get('avatarId')));
                if (!avatar.exists || avatar.get('userId') !== job.get('userId') || avatar.get('deleting')) {
                    throw Error('Render owner unavailable');
                }
                tx.update(ref, update);
            });
            res.status(200).json({ ok: true });
        }
        catch (e) {
            console.error('Callback Fehler');
            res.status(500).json({ error: 'Callback-Fehler' });
        }
    });
});
/**
 * RAG-System: Verarbeitet hochgeladene Dokumente
 */
exports.processDocument = functions
    .region('us-central1')
    .runWith({
    timeoutSeconds: accountErasure_1.documentImportSeconds,
    memory: '1GB',
    secrets: ['PINECONE_API_KEY', 'MISTRAL_API_KEY', 'OPENAI_API_KEY'],
})
    .https
    .onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
        try {
            if (req.method !== 'POST') {
                res.status(405).json({ error: 'Nur POST Requests erlaubt' });
                return;
            }
            const { userId, avatarId, documentId, content, metadata } = req.body;
            if (userId === 'global' && avatarId == null && req.body.action === 'replacePersonas') {
                if (!await (0, avatarHttpAccess_1.authorizedMaintenance)(req, res))
                    return;
                const { personas } = req.body;
                const write = () => new pinecone_service_1.PineconeService().replacePersonas(personas, accountErasure_1.documentImportSeconds);
                if (!await (0, accountErasure_1.runAccountDocumentImport)(userId, write)) {
                    res.sendStatus(403);
                    return;
                }
                res.status(200).json({ success: true, count: personas.length });
                return;
            }
            if (!userId || !documentId || !content || !metadata) {
                res.status(400).json({ error: 'userId, documentId, content und metadata sind erforderlich' });
                return;
            }
            if (userId === 'global' && avatarId == null) {
                if (!await (0, avatarHttpAccess_1.authorizedMaintenance)(req, res))
                    return;
                if (metadata.type !== 'text' || !Array.isArray(metadata.tags) || !metadata.tags.includes('scope:global_base') ||
                    typeof documentId !== 'string' || !/^[\w.-]+\.txt#\d+$/.test(documentId) || typeof content !== 'string') {
                    res.sendStatus(400);
                    return;
                }
            }
            else if (avatarId != null ? !await (0, avatarHttpAccess_1.authorizeAvatar)(req, res, userId, avatarId) : !await (0, avatarHttpAccess_1.verifiedCaller)(req, res, userId))
                return;
            const write = () => new rag_service_1.RAGService().processUploadedDocument(userId, documentId, content, { ...metadata, userId }, avatarId);
            if (!await (0, accountErasure_1.runAccountDocumentImport)(userId, write, avatarId)) {
                res.sendStatus(403);
                return;
            }
            res.status(200).json({
                success: true,
                message: 'Dokument erfolgreich verarbeitet',
                documentId,
            });
        }
        catch (_a) {
            res.status(500).json({ error: 'Dokument-Verarbeitung fehlgeschlagen' });
        }
    });
});
/**
 * RAG-System: Generiert KI-Avatar Antwort
 */
exports.generateAvatarResponse = functions
    .region('us-central1')
    .runWith({
    timeoutSeconds: 300,
    memory: '1GB',
    secrets: ['PINECONE_API_KEY', 'MISTRAL_API_KEY', 'OPENAI_API_KEY', 'GOOGLE_CSE_API_KEY', 'GOOGLE_CSE_CX'],
})
    .https
    .onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
        var _a;
        try {
            if (req.method !== 'POST') {
                res.status(405).json({ error: 'Nur POST Requests erlaubt' });
                return;
            }
            const { userId, avatarId, query, context, maxTokens, temperature } = req.body;
            if (!userId || typeof query !== 'string' || !query.trim() || query.length > 16000 ||
                (context != null && (typeof context !== 'string' || context.length > 16000)) ||
                (maxTokens != null && (!Number.isSafeInteger(maxTokens) || maxTokens < 1 || maxTokens > 500))) {
                res.status(400).json({ error: 'userId und query sind erforderlich' });
                return;
            }
            // Visitor chat uses avatarChat, which checks the Circle and books a turn.
            const access = avatarId != null ? await (0, avatarHttpAccess_1.authorizeAvatar)(req, res, userId, avatarId) : undefined;
            if (avatarId != null && !access)
                return;
            if (avatarId == null) {
                const caller = await (0, avatarHttpAccess_1.verifiedCaller)(req, res, userId);
                if (!caller)
                    return;
                if (((_a = caller.firebase) === null || _a === void 0 ? void 0 : _a.sign_in_provider) === 'anonymous') {
                    res.sendStatus(403);
                    return;
                }
            }
            const input = JSON.stringify([avatarId, query.trim(), context, maxTokens, temperature]);
            const response = await (0, providerWork_1.providerWork)(userId, 'rag', input, 300000, () => new rag_service_1.RAGService().generateAvatarResponse({
                userId, avatarId,
                avatarProfile: (0, avatarProfileFacts_1.avatarProfileFacts)(access === null || access === void 0 ? void 0 : access.avatar.data()),
                query,
                context,
                maxTokens,
                temperature,
            }));
            res.status(200).json(response);
        }
        catch (error) {
            const code = error === null || error === void 0 ? void 0 : error.code;
            if (code === 'resource-exhausted') {
                res.sendStatus(429);
                return;
            }
            if (code === 'permission-denied') {
                res.sendStatus(403);
                return;
            }
            res.status(500).json({ error: 'Avatar-Antwort-Generierung fehlgeschlagen' });
        }
    });
});
/**
 * RAG-System: Validiert System-Status
 */
exports.validateRAGSystem = functions
    .region('us-central1')
    .runWith({
    timeoutSeconds: 60,
    memory: '512MB',
    secrets: ['PINECONE_API_KEY', 'OPENAI_API_KEY'],
})
    .https
    .onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
        try {
            const ragService = new rag_service_1.RAGService();
            if (!await (0, avatarHttpAccess_1.authorizedMaintenance)(req, res))
                return;
            const isValid = await ragService.validateRAGSystem();
            res.status(200).json({
                success: true,
                ragSystemValid: isValid,
                timestamp: new Date().toISOString(),
            });
        }
        catch (error) {
            console.error('RAG system validation error');
            res.status(500).json({
                error: 'RAG-System-Validierung fehlgeschlagen',
                details: 'Validation failed'
            });
        }
    });
});
/**
 * Kaskadierendes Aufräumen bei Medien-Löschung
 * - Löscht zugehörige Storage-Thumbs (documents/images/videos/audio)
 * - Entfernt referenzierende timelineAssets und deren timelineItems in allen Playlists
 */
exports.onMediaDeleteCleanup = functions
    .region('us-central1')
    .runWith({ failurePolicy: true, timeoutSeconds: 540 })
    .firestore.document('avatars/{avatarId}/{collectionId}/{mediaId}')
    .onDelete(async (snap, context) => {
    if (context.params.collectionId === 'commentReports') {
        return (0, avatarModeration_1.finishReportDeletion)(snap.ref);
    }
    if (context.params.collectionId === 'galleryUploads' && snap.get('state') === 'cancelled') {
        return (0, mediaDeletion_1.cleanupCancelledGalleryUpload)(snap, admin.storage().bucket());
    }
    if (context.params.collectionId === 'galleryUploads' && snap.get('state') === 'expired') {
        return (0, mediaDeletion_1.resolveAbandonedGalleryUpload)(snap, admin.storage().bucket(), Date.parse(context.timestamp), true);
    }
    if (!isMediaCollection(context.params.collectionId))
        return;
    await (0, mediaDeletion_1.cleanupDeletedMedia)(snap, admin.storage().bucket(), Date.parse(context.timestamp));
});
exports.onMediaReplacementCleanup = functions.region('us-central1')
    .runWith({ failurePolicy: true, timeoutSeconds: 540 })
    .firestore.document('avatars/{avatarId}/{collectionId}/{mediaId}')
    .onUpdate(async (change) => {
    if (change.before.get('url') === change.after.get('url') &&
        change.before.get('thumbUrl') === change.after.get('thumbUrl'))
        return;
    await (0, mediaDeletion_1.cleanupMediaReplacement)(change.before, change.after, admin.storage().bucket());
});
exports.reconcileAbandonedGalleryUploads = functions.region('us-central1')
    .runWith({ timeoutSeconds: 540 })
    .pubsub.schedule('every 24 hours')
    .onRun(async () => {
    const results = await Promise.allSettled([
        (0, mediaDeletion_1.reconcileGalleryUploads)(admin.firestore(), admin.storage().bucket(), Date.now()),
        (0, accountErasure_2.reconcileProfileUploads)(Date.now()),
        (0, galleryStorage_2.reconcileGalleryTiers)(),
        (0, deletedAccountRecords_1.expireDeletedAccountRecords)(admin.firestore(), Date.now()),
        (0, mediaMoment_1.reconcileHistoricalCopies)(Date.now()),
        (0, mediaDeletion_1.reconcileMediaEdits)(admin.firestore(), admin.storage().bucket(), Date.now()),
    ]);
    for (const result of results)
        if (result.status === 'rejected')
            throw result.reason;
});
exports.onGalleryUploadCancelled = functions.region('us-central1')
    .runWith({ failurePolicy: true, timeoutSeconds: 540 })
    .firestore.document('avatars/{avatarId}/galleryUploads/{uploadId}')
    .onUpdate(async (change) => {
    if (change.before.get('state') !== 'cancelled' && change.after.get('state') === 'cancelled') {
        await (0, mediaDeletion_1.cleanupCancelledGalleryUpload)(change.after, admin.storage().bucket());
    }
});
// TTL or a cancelled edit ends an unpublished reservation. The handler is
// restartable and also receives the publication marker when a completed job expires.
exports.onMediaRevisionJobWrite = functions
    .region('us-central1')
    .runWith({ failurePolicy: true, timeoutSeconds: 540 })
    .firestore.document('avatars/{avatarId}/mediaRevisionJobs/{revision}')
    .onWrite((change, context) => {
    if (change.after.exists && !(change.before.get('state') === 'pending' && change.after.get('state') === 'cancelled'))
        return;
    return (0, mediaDeletion_1.cleanupRevisionJob)(change.after.exists ? change.after : change.before, admin.storage().bucket(), Date.parse(context.timestamp));
});
exports.onTimelineAssetDelete = functions
    .region('us-central1')
    .runWith({ failurePolicy: true, timeoutSeconds: 540 })
    .firestore.document('avatars/{avatarId}/playlists/{playlistId}/timelineAssets/{assetId}')
    .onDelete((snap, context) => (0, mediaDeletion_1.cleanupDeletedAsset)(snap, Date.parse(context.timestamp)));
/**
 * Backfill originalFileName für existierende Medien
 * Extrahiert den Dateinamen aus der URL und setzt ihn in Firestore
 */
exports.backfillOriginalFileNames = functions
    .region('us-central1')
    .runWith({ timeoutSeconds: 540, memory: '2GB' })
    .https.onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
        if (!await (0, avatarHttpAccess_1.authorizedMaintenance)(req, res))
            return;
        try {
            const db = admin.firestore();
            const avatars = await db.collection('avatars').get();
            const results = [];
            let updated = 0;
            let skipped = 0;
            for (const avatarDoc of avatars.docs) {
                const avatarId = avatarDoc.id;
                const allMedia = await (0, mediaMaintenance_1.mediaDocuments)(avatarDoc.ref);
                for (const row of allMedia) {
                    const mediaId = row.id;
                    try {
                        const filename = await (0, mediaMaintenance_1.repairOriginalName)(row, admin.storage().bucket().name);
                        if (!filename) {
                            skipped++;
                            continue;
                        }
                        updated++;
                        results.push({ avatarId, mediaId, status: 'updated', originalFileName: filename });
                    }
                    catch (e) {
                        results.push({
                            avatarId,
                            mediaId,
                            status: 'error',
                            error: 'Processing failed'
                        });
                    }
                }
            }
            const errors = results.filter(r => r.status === 'error');
            res.status(errors.length ? 207 : 200).json({
                success: errors.length === 0, failed: errors.length,
                updated,
                skipped,
                total: updated + skipped + errors.length,
                results: [...errors, ...results.filter(r => r.status !== 'error')].slice(0, 100),
                truncated: results.length > 100,
            });
        }
        catch (e) {
            res.status(500).json({ error: 'Processing failed' });
        }
    });
});
// HTTP Function: Backfill fehlender Firestore-Einträge für Videos in Storage
exports.backfillVideoDocuments = functions
    .runWith({ timeoutSeconds: 540, memory: '1GB' })
    .https.onRequest(async (req, res) => {
    const corsHandler = (0, cors_1.default)({ origin: true });
    corsHandler(req, res, async () => {
        if (!await (0, avatarHttpAccess_1.authorizedMaintenance)(req, res))
            return;
        try {
            const db = admin.firestore();
            const bucket = admin.storage().bucket();
            const results = [];
            let created = 0;
            let skipped = 0;
            const avatarsSnapshot = await db.collection('avatars').get();
            for (const avatar of avatarsSnapshot.docs) {
                const repaired = await (0, mediaMaintenance_1.repairVideoDocuments)(avatar, bucket);
                created += repaired.created.length;
                skipped += repaired.skipped;
                for (const item of repaired.created) {
                    results.push({ avatarId: avatar.id, mediaId: item.id, originalFileName: item.originalFileName, status: 'created' });
                }
            }
            res.status(200).json({
                success: true,
                created,
                skipped,
                total: created + skipped,
                results: results.slice(0, 100),
            });
        }
        catch (e) {
            console.error('Backfill-Fehler');
            res.status(500).json({ error: 'Backfill failed' });
        }
    });
});
var videoPoster_2 = require("./videoPoster");
Object.defineProperty(exports, "extractVideoFrameAtPosition", { enumerable: true, get: function () { return videoPoster_2.extractVideoFrameAtPosition; } });
var trimVideo_1 = require("./trimVideo");
Object.defineProperty(exports, "trimVideo", { enumerable: true, get: function () { return trimVideo_1.trimVideo; } });
var heroUpload_1 = require("./heroUpload");
Object.defineProperty(exports, "finishHeroMp4", { enumerable: true, get: function () { return heroUpload_1.finishHeroMp4; } });
var legalDeclarations_1 = require("./legalDeclarations");
Object.defineProperty(exports, "submitLegalDeclaration", { enumerable: true, get: function () { return legalDeclarations_1.submitLegalDeclaration; } });
Object.defineProperty(exports, "manageLegalDeclarations", { enumerable: true, get: function () { return legalDeclarations_1.manageLegalDeclarations; } });
// HTTP Function: Generiere Thumbnails für alle Videos ohne thumbUrl
exports.generateMissingVideoThumbs = functions
    .runWith({ timeoutSeconds: 540, memory: '2GB' })
    .https.onRequest(async (req, res) => {
    const corsHandler = (0, cors_1.default)({ origin: true });
    corsHandler(req, res, async () => {
        if (!await (0, avatarHttpAccess_1.authorizedMaintenance)(req, res))
            return;
        try {
            const db = admin.firestore();
            const results = [];
            let processed = 0;
            // Hole alle Avatare
            const avatarsSnapshot = await db.collection('avatars').get();
            for (const avatarDoc of avatarsSnapshot.docs) {
                const avatarId = avatarDoc.id;
                // Hole alle Videos ohne thumbUrl
                const videosSnapshot = await db.collection('avatars')
                    .doc(avatarId)
                    .collection('videos')
                    .get();
                for (const videoDoc of videosSnapshot.docs) {
                    const mediaId = videoDoc.id;
                    // Prüfe ob thumbUrl fehlt
                    if ((0, mediaMaintenance_1.needsVideoPoster)(videoDoc, admin.storage().bucket().name)) {
                        try {
                            if (!await createVideoThumbFromFirstFrame(videoDoc))
                                continue;
                            processed++;
                            results.push({
                                avatarId,
                                mediaId,
                                status: 'success',
                            });
                        }
                        catch (e) {
                            console.error('Fehler bei Thumbnail-Generierung');
                            results.push({
                                avatarId,
                                mediaId,
                                status: 'error',
                                error: 'Thumbnail generation failed',
                            });
                        }
                    }
                }
            }
            const errors = results.filter(r => r.status === 'error');
            res.status(errors.length ? 207 : 200).json({
                success: errors.length === 0, failed: errors.length,
                processed, total: results.length, truncated: results.length > 100,
                results: [...errors, ...results.filter(r => r.status !== 'error')].slice(0, 100),
            });
        }
        catch (e) {
            console.error('Generate-Thumbnails-Fehler');
            res.status(500).json({ error: 'Thumbnail generation failed' });
        }
    });
});
//# sourceMappingURL=index.js.map