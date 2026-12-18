import { liveVoiceChat } from './chatCapabilities';
/**
 * Haupt-Cloud Function für Live AI-Assistenten
 * Stand: 04.09.2025 - Mit geklonter Stimme und Echtzeit-Video-Lippensynchronisation
 */

import 'dotenv/config';
import { speechAccess, speechAudio } from './liveSpeech';
export { authorizeLiveSpeech } from './liveSpeech';
import * as functions from 'firebase-functions/v1';
import * as admin from 'firebase-admin';
import cors from 'cors';
import { generateSpeech, validateTextLength } from './textToSpeech';
import { generateLipsyncVideo, validateVideoRequest } from './vertexAI';
import { getConfig } from './config';
import { RAGService } from './rag_service';
import {documentImportSeconds,runAccountDocumentImport} from './accountErasure';
import {avatarProfileFacts} from './avatarProfileFacts';
import { authorizeAvatar, authorizedMaintenance, verifiedCaller, verifiedToken } from './avatarHttpAccess';
import fetch from 'node-fetch';
// import OpenAI from 'openai'; // Nicht benötigt, nutzen native fetch
import { PassThrough } from 'stream';
import { pipeline } from 'node:stream/promises';
import ffmpegPath from 'ffmpeg-static';
import ffmpeg from 'fluent-ffmpeg';
import * as fs from 'fs';
import * as os from 'os';
import { randomUUID } from 'crypto';
import * as path from 'path';
import sharp from 'sharp';
import { applyAudioThumbnail, createAudioWaveform } from './audioWaveform';
import { cleanupDeletedMedia, cleanupDeletedAsset, cleanupDeletedObject, cleanupRevisionJob, cleanupCancelledGalleryUpload, resolveAbandonedGalleryUpload, reconcileGalleryUploads } from './mediaDeletion';
import { attachVideoPoster, mediaDocuments, needsVideoPoster, publishImageThumbnail, repairDocumentThumbs, repairOriginalName,
  repairVideoDocuments, restoreSelectedProfileCover, updateUnchanged } from './mediaMaintenance';
import * as functionsStorage from 'firebase-functions/v2/storage';
import { onRequest } from 'firebase-functions/v2/https';

// Exports
export {indexAvatarFavoriteMembers} from './avatarFavoriteMembers';
export {avatarAccess, indexPrivateAvatarNames} from './avatarAccess';
export {moderateAvatar, resolveReportedAuthor} from './avatarModeration';
import {reconcileProfileUploads} from './accountErasure';
export {manageAccountErasure, onHauauAccountDeleted, processAccountErasure, retireProfileImage} from './accountErasure';
export * from './avatarChat';
export {artistIndex} from './campaignArtistIndex';
export {getPublicAvatars, notifyPublicAvatarChange} from './publicAvatarDirectory';
export {indexOwnerAvatarList, prepareOwnerAvatarList} from './ownerAvatarListIndex';
export {avatarCommunity} from './avatarCommunity';
export {getMomentAvatarLabels} from './momentAvatarLabels';
export * from './memoryApi';
export * from './avatarMemoryFiles';
export {syncAvatarProfileKnowledge} from './avatarProfileIndex';
export * from './factReview';
export * from './providerMedia';
export * from './stripeCheckout';
export {manageStorageSubscription} from './storageSubscription';
export {reserveOwnerStorage, ownerObjectFinalized, ownerObjectDeleted} from './ownerStorage';
export * from './invoiceGenerator';
export {
  cancelMediaCheckout, copyMediaToMoments, createMediaCheckoutSession,
  handleMediaPurchaseWebhook, mediaCheckoutWebhook,
} from './mediaCheckout';
export * from './stripeConnect';
export {sellerWithdrawal} from './sellerWithdrawal';
export {settleMediaConnectSale,retryMediaConnectSales} from './mediaConnectSettlement';
export {reconcileMediaSellerTaxRefund} from './mediaSellerTax';
export * from './paymentMethods';
export * from './mediaPurchase';
export {circleAction} from './circles';
export {fanVideoAction,expireFanVideos} from './fanVideos';
export {ghostLabelAction,ghostRelease} from './ghostLabels';
export {ghostCashCheckout} from './ghostCash';
export {ghostCreditOverview} from './ghostWallet';
export {ghostAvatarShare} from './ghostAvatarShare';
export {timelineAdAction,closeTimelineAds} from './timelineAds';
export {campaignMediaCheckout} from './campaignCart';
export {campaignMediaDownload} from './campaignDownloads';
export {sendPurchaseConfirmation,retryPurchaseConfirmations} from './purchaseConfirmation';
export { onCreditMediaStageExpired } from './mediaCreditStaging';
export { getMediaTimelineOffers } from './mediaTimeline';
export { getMediaOfferPreview } from './mediaOfferPreview';
export {queueVideoPreview, queueReplacedVideoObject, generateVideoPreview, backfillVideoPreviews} from './videoPreviewJobs';

// Entfernt: Social-APIs (Instagram/Facebook) und serverseitige Social-Caches.
// Wir arbeiten ausschließlich mit clientseitigen Embeds (blockquote + embed.js).
// export * from './social';
// export * from './social_oauth';
// export * from './social_oauth_facebook';
export * from './tiktok_prefetch';
export * from './instagram_thumb';
export * from './x_thumb';
export * from './linkedin_thumb';

// Admin init (falls notwendig)
if (!admin.apps.length) {
  try {
    admin.initializeApp();
  } catch (_) {}
}

// CORS für Cross-Origin Requests
const corsHandler = cors({ origin: true });


/**
 * Haupt-Cloud Function für Live-Video-Generierung
 * HTTP-Trigger für optimale Streaming-Kontrolle
 */
export const generateLiveVideo = functions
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

        if (!await authorizedMaintenance(req, res)) return;
        const { text } = req.body || {};
        if (typeof text !== 'string' || !validateTextLength(text).isValid) {
          res.status(400).json({ error: 'Text ist erforderlich' });
          return;
        }

        console.log('Live video input length:', text.length);

        // Konfiguration laden
        const config = await getConfig();

        // Schritt 1: Text-to-Speech mit Custom Voice
        console.log('Schritt 1: Generiere Audio mit Custom Voice...');
        const ttsResponse = await generateSpeech({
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
        const validation = validateVideoRequest(videoRequest);
        if (!validation.isValid) {
          res.status(400).json({ error: validation.message });
          return;
        }

        const videoResponse = await generateLipsyncVideo(videoRequest);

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

        // Debug: in GCS mitloggen und gleichzeitig an Client streamen
        const bucket2 = admin.storage().bucket();
        const debugPath = `debug/lipsync_${Date.now()}.mp4`;
        let signedUrl: string | null = null;
        const pass = new PassThrough();
        const gcsWrite = bucket2.file(debugPath).createWriteStream({ contentType: 'video/mp4' });
        pass.pipe(gcsWrite);
        gcsWrite.on('finish', async () => {
          try {
            const [url] = await bucket2.file(debugPath).getSignedUrl({ action: 'read', expires: Date.now() + 7*24*3600*1000 });
            signedUrl = url;
            console.log('Lipsync recording stored');
          } catch (e) {
            console.warn('Signed URL creation failed');
          }
        });

        // Video-Stream an Client weiterleiten und in pass schreiben
        videoResponse.videoStream.on('data', (chunk: any) => {
          res.write(chunk);
          pass.write(chunk);
        });

        videoResponse.videoStream.on('end', () => {
          pass.end();
          if (signedUrl) {
            try { res.setHeader('X-Video-URL', signedUrl); } catch {}
          }
          console.log('Video-Stream beendet');
          res.end();
        });

        videoResponse.videoStream.on('error', () => {
          console.error('Stream-Fehler');
          if (!res.headersSent) {
            res.status(500).json({ error: 'Stream-Fehler aufgetreten' });
          } else {
            res.end();
          }
        });

        // Client-Disconnect Handling
        req.on('close', () => {
          console.log('Client hat Verbindung getrennt');
          if ((videoResponse.videoStream as any).destroy) {
            (videoResponse.videoStream as any).destroy();
          }
        });

      } catch (error) {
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

export {avatarPreparedContent} from './preparedContent';
export {promotionAction} from './promotions';
export {chatAdPlacement} from './chatAds';
export {gravityChatAd} from './gravityChatAd';
export {notifyCampaignInvitationChange,notifyCampaignConsentChange} from './campaignInvitationChanges';
export {suggestCampaignCandidates} from './campaignDiscovery';
export {manageAdConnections} from './adConnections';
export {processPromotionCampaigns,paidPromotion,startCampaignAdBooking,retryCampaignAdBookings} from './campaignDelivery';
export {syncPreparedAnswer, preparedChatContext} from './preparedAnswerIndex';

// Spiegelung: invoiceAnchors → Transaktion (verhindert UI‑Flackern und doppelte Reads)
// Entfernt: Spiegelung aus einer separaten Collection. Anchordaten liegen direkt unter
// users/{userId}/transactions/{txId}.invoiceAnchors

/**
 * Health Check Endpoint
 */
export const healthCheck = functions
  .region('us-central1')
  .https
  .onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
      try {
        const config = await getConfig();
        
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
      } catch (error) {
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
export const testTTS = functions
  .region('us-central1')
  .runWith({ secrets: ['ELEVENLABS_API_KEY','ELEVEN_VOICE_ID','ELEVEN_TTS_MODEL'] })
  .https
  .onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
      try {
        if (req.method !== 'POST') {
          res.status(405).json({ error: 'Nur POST Requests erlaubt' });
          return;
        }

        if (!liveVoiceChat()) { res.sendStatus(404); return; }
        const caller = await verifiedToken(req, res);
        if (!caller) return;
        if (caller.firebase.sign_in_provider === 'anonymous') { res.sendStatus(403); return; }
        const { text, voiceId, modelId, stability, similarity } = req.body || {};
        if (typeof text !== 'string' || !validateTextLength(text).isValid) {
          res.status(400).json({ error: 'Text ist erforderlich' });
          return;
        }

        const maintenance = !req.body?.avatar_id && !req.body?.avatarId;
        if (maintenance && !await authorizedMaintenance(req,res)) return;
        const selection = await speechAccess(caller.uid, {
          ...req.body, voice_id:req.body?.voice_id ?? voiceId ??
            (req.body?.avatarId || req.body?.avatar_id ? null : process.env.ELEVEN_VOICE_ID || '21m00Tcm4TlvDq8ikWAM'),
        }, 'audio',maintenance).catch(() => null);
        if (!selection?.voice_id) { res.sendStatus(403); return; }
        // 1) ElevenLabs bevorzugen, falls Key vorhanden
        const elevenKey = process.env.ELEVENLABS_API_KEY?.trim();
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
          const buf = await speechAudio(r);
          if (buf) {
            res.setHeader('Content-Type', 'audio/mpeg');
            res.setHeader('Content-Length', buf.length.toString());
            res.send(buf);
            return;
          }
        }

        // 2) Fallback: Google TTS
        const ttsResponse = await generateSpeech({ text, languageCode: 'de-DE' });
        res.setHeader('Content-Type', 'audio/mpeg');
        res.setHeader('Content-Length', ttsResponse.audioContent.length.toString());
        res.send(ttsResponse.audioContent);

      } catch (error) {
        res.status(500).json({error:'TTS Fehler'});
      }
    });
  });

// Produktiver Alias: gleicher Handler wie testTTS, aber unter dem Namen "tts"
export const tts = testTTS;

// Uploads and Firestore pointer updates are separate commits. Even an unlisted
// thumbnail may belong to a pending upload, a playlist or an older purchase.
async function runCleanerForAvatar(avatarId: string) {
  const avatar = admin.firestore().collection('avatars').doc(avatarId);
  const rows = await mediaDocuments(avatar);
  const fixedDocumentThumbs = await repairDocumentThumbs(avatar, admin.storage().bucket(), rows);
  return {deletedFiles: 0, fixedDocumentThumbs, mediaCount: rows.length};
}

export const cleanStorageAndFixDocThumbs = functions
  .region('us-central1')
  .runWith({ timeoutSeconds: 540, memory: '1GB' })
  .https.onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
      if (!await authorizedMaintenance(req, res)) return;
      try {
        const avatarId = (req.query.avatarId as string || '').trim();
        if (!avatarId) {
          res.status(400).json({ error: 'avatarId fehlt' });
          return;
        }
        const out = await runCleanerForAvatar(avatarId);
        res.status(200).json(out);
      } catch (e) {
        console.error('Cleaner error');
        res.status(500).json({ error: 'Cleaning failed' });
      }
    });
  });

export {scheduledStorageClean, advanceWeeklyMediaMaintenance, retryWeeklyMediaMaintenance} from './weeklyMediaMaintenance';

// Manual trigger for all avatars (one-off)
export const cleanAllAvatarsNow = functions
  .region('us-central1')
  .runWith({ timeoutSeconds: 540, memory: '1GB' })
  .https.onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
      if (!await authorizedMaintenance(req, res)) return;
      try {
        const db = admin.firestore();
        const avatars = await db.collection('avatars').select('id').get();
        const results: any[] = [];
        for (const doc of avatars.docs) {
          const r = await runCleanerForAvatar(doc.id);
          results.push({ avatarId: doc.id, ...r });
        }
        res.status(200).json({ results });
      } catch (e) {
        res.status(500).json({ error: (e as any)?.message || 'unknown' });
      }
    });
  });

async function runBackfillThumbsForAvatar(avatarId: string) {
  const avatar = admin.firestore().collection('avatars').doc(avatarId);
  const rows = await mediaDocuments(avatar);
  let updated = await repairDocumentThumbs(avatar, admin.storage().bucket(), rows);
  for (const row of rows) {
    const url = row.get('url');
    if (row.ref.parent.id === 'images' && !row.get('thumbUrl') && typeof url === 'string' && url) {
      if (await updateUnchanged(row, {thumbUrl: url})) updated++;
    }
  }
  return {updatedThumbs: updated, mediaCount: rows.length};
}

export const backfillThumbsAllAvatars = functions
  .region('us-central1')
  .runWith({ timeoutSeconds: 540, memory: '1GB' })
  .https.onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
      if (!await authorizedMaintenance(req, res)) return;
      try {
        const db = admin.firestore();
        const avatars = await db.collection('avatars').select('id').get();
        const results: any[] = [];
        for (const doc of avatars.docs) {
          const r = await runBackfillThumbsForAvatar(doc.id);
          results.push({ avatarId: doc.id, ...r });
        }
        res.status(200).json({ results });
      } catch (e) {
        res.status(500).json({ error: (e as any)?.message || 'unknown' });
      }
    });
  });

// Backfill: setzt fehlende Audio-Thumbs (Platzhalter: nutzt Audio-URL als thumbUrl)
async function runBackfillAudioThumbsForAvatar(avatarId: string) {
  const db = admin.firestore();
  const snap = await db.collection('avatars').doc(avatarId).collection('audios').get();
  let updated = 0;
  for (const d of snap.docs) {
    const m = d.data() as any;
    const has = typeof m.thumbUrl === 'string' && m.thumbUrl.length > 0;
    if (!has && typeof m.url === 'string' && m.url.length > 0) {
      if (await applyAudioThumbnail(d, m.url, 16/9)) updated++;
    }
  }
  return { updatedAudioThumbs: updated, audioCount: snap.size };
}

export const backfillAudioThumbsAllAvatars = functions
  .region('us-central1')
  .runWith({ timeoutSeconds: 540, memory: '1GB' })
  .https.onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
      if (!await authorizedMaintenance(req, res)) return;
      try {
        const db = admin.firestore();
        const avatars = await db.collection('avatars').select('id').get();
        const results: any[] = [];
        for (const doc of avatars.docs) {
          const r = await runBackfillAudioThumbsForAvatar(doc.id);
          results.push({ avatarId: doc.id, ...r });
        }
        res.status(200).json({ results });
      } catch (e) {
        res.status(500).json({ error: (e as any)?.message || 'unknown' });
      }
    });
  });

export const backfillAudioWaveforms = functions
  .region('us-central1')
  .runWith({ timeoutSeconds: 540, memory: '2GB' })
  .https.onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
      if (!await authorizedMaintenance(req, res)) return;
      try {
        const avatarId = (req.query.avatarId as string || '').trim();
        if (!avatarId) { res.status(400).json({ error: 'avatarId fehlt' }); return; }
        const db = admin.firestore();
        const qs = await db.collection('avatars').doc(avatarId).collection('audios').get();
        let created = 0;
        for (const d of qs.docs) {
          const m = d.data() as any;
          if (!m || !m.url) continue;
          const has = typeof m.thumbUrl === 'string' && m.thumbUrl.length > 0;
          if (has && m.thumbUrl !== m.url) continue;
          try { if (await createAudioWaveform(d)) created++; } catch { console.warn('waveform fail'); }
        }
        res.status(200).json({ avatarId, created, total: qs.size });
      } catch (e) {
        res.status(500).json({ error: (e as any)?.message || 'unknown' });
      }
    });
  });

// The decoded frame already has the display rotation applied. The bundled
// encoder does not ship ffprobe, and an unknown ratio must never become 16:9.
async function decodePoster(src:string, framePath:string) {
  for (const seconds of [2,0]) {
    try {
      await new Promise<void>((resolve,reject) => {
        (ffmpeg as any)(src).seekInput(seconds).frames(1)
          .on('end',()=>resolve()).on('error',reject).save(framePath);
      });
      const {width,height} = await sharp(framePath).metadata();
      if (width && height) return {width,height};
    } catch (error) {
      if (!seconds) throw error;
    }
  }
  throw Error('Missing video frame');
}

// Video: Thumb aus erstem Frame generieren, wenn nicht vorhanden
async function createVideoThumbFromFirstFrame(snapshot: FirebaseFirestore.DocumentSnapshot) {
  const bucket = admin.storage().bucket();
  if (!needsVideoPoster(snapshot, bucket.name)) return false;
  const avatarId = snapshot.ref.parent.parent!.id;
  const mediaId = snapshot.id;
  const videoUrl = snapshot.get('url') as string;
  if (ffmpegPath) (ffmpeg as any).setFfmpegPath(ffmpegPath);
  const tmpDir = os.tmpdir();
  const random = randomUUID();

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
  } catch {
    // Ignorieren – Fallback .mp4
  }

  const src = path.join(tmpDir, `${mediaId}_${random}${ext}`);
  const selectedFrame = path.join(tmpDir, `${mediaId}_${random}_thumb.jpg`);
  
  const dest = `avatars/${avatarId}/videos/thumbs/${mediaId}_${random}.jpg`;
  let signed: string;
  let aspectRatio: number;
  try {
    const res = await fetch(videoUrl);
    if (!res.ok || !res.body) throw new Error(`download video failed ${res.status}`);
    await pipeline(res.body,fs.createWriteStream(src));
    const frame = await decodePoster(src,selectedFrame);
    aspectRatio = frame.width/frame.height;
    await bucket.upload(selectedFrame, {
      destination: dest,
      preconditionOpts: {ifGenerationMatch: 0},
      contentType: 'image/jpeg',
      metadata: { cacheControl: 'public,max-age=31536000,immutable' },
    });
    [signed] = await bucket.file(dest).getSignedUrl({ action: 'read', expires: Date.now() + 365 * 24 * 3600 * 1000 });
  } finally {
    try { fs.unlinkSync(src); } catch {}
    try { fs.unlinkSync(selectedFrame); } catch {}
  }
  
  const attached = await attachVideoPoster(snapshot, signed, aspectRatio, bucket.name);
  if (!attached) await bucket.file(dest).delete({ignoreNotFound:true});
  return attached;
}

// DEPRECATED: Alte Storage-Triggers entfernt (ersetzt durch Firestore-Triggers)
// Grund: Doppelte Thumb-Generierung vermeiden

// Direct Storage deletes can also leave thumbnails behind in older profiles.
export const onMediaObjectDelete = functionsStorage.onObjectDeleted({region: 'us-central1', retry: true}, async event => {
  const name = event.data.name;
  const parts = name.split('/');
  if (parts.length !== 4 || parts[0] !== 'avatars' || !parts[1]) return;
  await cleanupDeletedObject(admin.firestore().collection('avatars').doc(parts[1]),
    admin.storage().bucket(event.data.bucket), name, Date.parse(event.time));
});

function isMediaCollection(collectionId: string): boolean {
  return ['images', 'videos', 'documents', 'audios'].includes(collectionId);
}

export const onMediaCreateSetAvatarImage = functions
  .region('us-central1')
  .firestore.document('avatars/{avatarId}/{collectionId}/{mediaId}')
  .onCreate(async (snap, ctx) => {
    try {
      const collectionId = ctx.params.collectionId as string;
      if (collectionId !== 'images') return;
      const avatarId = ctx.params.avatarId as string;
      const createdUrl = snap.get('url');
      if (typeof createdUrl !== 'string' || !createdUrl) return;
      const avatar = await admin.firestore().collection('avatars').doc(avatarId).get();
      await restoreSelectedProfileCover(avatar, admin.storage().bucket(), createdUrl);
    } catch (e) {
      console.warn('onMediaCreateSetAvatarImage error');
    }
  });

// Firestore Trigger: Bei Audio-Upload fehlende thumbUrl sofort setzen (Platzhalter: url)
export const onMediaCreateSetAudioThumb = functions
  .region('us-central1')
  .runWith({ memory: '1GB', timeoutSeconds: 120 })
  .firestore.document('avatars/{avatarId}/{collectionId}/{mediaId}')
  .onCreate(async (snap, ctx) => {
    try {
      const collectionId = ctx.params.collectionId as string;
      if (collectionId !== 'audios') return;
      const data = snap.data() as any;
      if (!data) return;
      const url = data.url as string | undefined;
      if (!url || url.length === 0) return;
      // Erzeuge echte Waveform sofort
      try {
        if (!(await createAudioWaveform(snap))) await applyAudioThumbnail(snap, url, 16/9);
      } catch (e) {
        console.error('Audio waveform generation failed');
        // Fallback: setze zumindest die Audio-URL als Thumb
        await applyAudioThumbnail(snap, url, 16/9);
      }
    } catch (e) {
      console.error('onMediaCreateSetAudioThumb error');
    }
  });

// Firestore Trigger: Bei Image-Upload erstelle Thumb (9:16 oder 16:9 zugeschnitten)
export const onMediaCreateSetImageThumb = functions
  .region('us-central1')
  .firestore.document('avatars/{avatarId}/{collectionId}/{mediaId}')
  .onCreate(async (snap, ctx) => {
    try {
      const collectionId = ctx.params.collectionId as string;
      if (collectionId !== 'images') return;
      const data = snap.data() as any;
      if (!data) return;
      if (data.thumbUrl) return;
      const url = data.url as string | undefined;
      if (!url) return;
      // Lade Bytes: unterstütze sowohl https Download-URLs als auch gs:// Pfade
      let buf: Buffer | null = null;
      try {
        if (url.startsWith('gs://')) {
          const u = url.replace('gs://', '');
          const i = u.indexOf('/');
          const pathOnly = i >= 0 ? u.substring(i + 1) : '';
          const [bytes] = await admin.storage().bucket().file(pathOnly).download();
          buf = Buffer.from(bytes);
        } else {
          const res = await (fetch as any)(url);
          if ((res as any).ok) buf = Buffer.from(await (res as any).arrayBuffer());
        }
      } catch (e) {
        console.warn('image fetch failed');
      }
      if (!buf) return;
      const meta = await sharp(buf).metadata();
      const ar = (meta.width || 1) / (meta.height || 1);
      const portrait = ar < 1.0;
      const targetAR = portrait ? 9/16 : 16/9;
      // zentriertes Crop auf targetAR
      let width = meta.width || 0;
      let height = meta.height || 0;
      if (width <= 0 || height <= 0) return;
      let cropW = width;
      let cropH = Math.round(width / targetAR);
      if (cropH > height) {
        cropH = height;
        cropW = Math.round(cropH * targetAR);
      }
      const left = Math.max(0, Math.floor((width - cropW) / 2));
      const top = Math.max(0, Math.floor((height - cropH) / 2));
      const outBuf = await sharp(buf)
        .extract({ left, top, width: cropW, height: cropH })
        .resize(720)
        .jpeg({ quality: 80 })
        .toBuffer();
      await publishImageThumbnail(snap, admin.storage().bucket(), outBuf, targetAR);
    } catch (e) {
      console.warn('onMediaCreateSetImageThumb error');
    }
  });

// Firestore Trigger: Bei Video-Upload versuche vorhandenes Storage-Thumb zu setzen
export const onMediaCreateSetVideoThumb = functions
  .region('us-central1')
  .runWith({ timeoutSeconds: 180, memory: '1GB' })
  .firestore.document('avatars/{avatarId}/{collectionId}/{mediaId}')
  .onCreate(async (snap, ctx) => {
    try {
      if (ctx.params.collectionId === 'videos') await createVideoThumbFromFirstFrame(snap);
    } catch (e) {
      console.warn('onMediaCreateSetVideoThumb error');
    }
  });

export const onProfileVideoSourceChanged = functions.region('us-central1')
  .runWith({ timeoutSeconds:180, memory:'1GB' })
  .firestore.document('avatars/{avatarId}/videos/{mediaId}')
  .onUpdate(async change => {
    const url = change.after.get('url');
    if (url && url !== change.before.get('url')) {
      await createVideoThumbFromFirstFrame(change.after);
    }
  });

// Firestore Trigger: Bei Document-Upload erstelle Platzhalter-Thumb (wird später vom Client überschrieben)
export const onMediaCreateSetDocumentThumb = functions
  .region('us-central1')
  .firestore.document('avatars/{avatarId}/{collectionId}/{mediaId}')
  .onCreate(async (snap, ctx) => {
    try {
      const collectionId = ctx.params.collectionId as string;
      if (collectionId !== 'documents') return;
      const data = snap.data() as any;
      if (!data) return;
      if (data.thumbUrl) return; // bereits gesetzt
      
      // NEU: Für neue Dokumente NICHTS tun - User croppt manuell!
      // Cloud Function soll NICHT automatisch alte Thumbnails suchen und setzen.
      console.log(`⏳ Document thumb will be generated by client after manual crop`);
    } catch (e) {
      console.warn('onMediaCreateSetDocumentThumb error');
    }
  });

// Backfill: Korrigiere aspectRatio für alle Videos basierend auf echten Dimensionen
export const fixVideoAspectRatios = functions
  .region('us-central1')
  .runWith({ timeoutSeconds: 540, memory: '2GB' })
  .https.onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
      if (!await authorizedMaintenance(req, res)) return;
      try {
        if (ffmpegPath) (ffmpeg as any).setFfmpegPath(ffmpegPath);
        const db = admin.firestore();
        const avatars = await db.collection('avatars').get();
        const results: any[] = [];
        
        for (const avatarDoc of avatars.docs) {
          const avatarId = avatarDoc.id;
          const mediaSnap = await db.collection('avatars').doc(avatarId)
            .collection('videos')
            .get();
          
          for (const mediaDoc of mediaSnap.docs) {
            const data = mediaDoc.data() as any;
            const mediaId = mediaDoc.id;
            const videoUrl = data.url as string;
            
            if (!videoUrl) {
              results.push({ avatarId, mediaId, status: 'no_url' });
              continue;
            }
            
            const src = path.join(os.tmpdir(), `${randomUUID()}_fix.mp4`);
            try {
              // Download Video temporär
              const res = await (fetch as any)(videoUrl);
              if (!(res as any).ok) {
                results.push({ avatarId, mediaId, status: 'download_failed' });
                continue;
              }
              await pipeline(res.body,fs.createWriteStream(src));
              const videoStream = await decodePoster(src,src+'.jpg');
              if (videoStream?.width && videoStream?.height) {
                const aspectRatio = videoStream.width / videoStream.height;
                const oldAR = data.aspectRatio;
                
                if (!await updateUnchanged(mediaDoc, {aspectRatio})) {
                  results.push({avatarId, mediaId, status: 'changed'});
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
              } else {
                results.push({ avatarId, mediaId, status: 'no_dimensions' });
              }
            } catch (e: any) {
              results.push({ avatarId, mediaId, status: 'error', error: 'Aspect ratio update failed' });
            } finally {
              try { fs.unlinkSync(src); } catch {}
              try { fs.unlinkSync(src+'.jpg'); } catch {}
            }
          }
        }
        
        res.status(200).json({ success: true, results, total: results.length });
      } catch (e: any) {
        res.status(500).json({ error: 'Aspect ratio update failed' });
      }
    });
  });

// 🧮 Credits für Services (Dynamics, LiveAvatar, VoiceClone) abbuchen
export { setSellerDisclosure } from './sellerDisclosure';
export {getAvatarBundleEditor,setAvatarBundle} from './avatarBundleEditor';
export {manageMediaMusicRights,verifyGalleryTrack} from './mediaMusicRights';
export { normalizeCreditWallet, spendServiceCredits } from './serviceCredits';
export { generateAvatarTraining, retireAvatarVoices, removePrivateVoiceSample, cleanupPrivateVoiceSample } from './avatarTraining';
export { createPaidLiveAvatar, getPaidLiveAvatarStatus, releaseStalledLiveAvatarPayments } from './liveAvatarGeneration';
export { deleteOwnedAvatar, prepareAccountDeletion } from './avatarDeletion';

// Restore/Set avatar cover images if missing or broken
export const restoreAvatarCovers = functions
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
            out.push({id: doc.id, status: await restoreSelectedProfileCover(doc, bucket)});
          } catch {
            out.push({id: doc.id, status: 'failedSet'});
          }
        }
        res.status(200).json({ results: out });
      } catch (e) {
        res.status(500).json({ error: (e as any)?.message || 'unknown' });
      }
    });
  });

/**
 * LLM Router: OpenAI primär (gpt-4o-mini), Gemini Fallback
 * Body: { messages: [{role:'system'|'user'|'assistant', content:string}], maxTokens?, temperature? }
 */
export const llm = onRequest({
  region: 'us-central1',
  cors: true,
  invoker: 'public',
  secrets: ['OPENAI_API_KEY']
}, async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.status(204).send('');
    return;
  }
  try {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Nur POST Requests erlaubt' });
      return;
    }
    if (!await authorizedMaintenance(req, res)) return;
    const { messages, maxTokens, temperature } = req.body || {};
    if (!Array.isArray(messages) || !messages.length ||
        messages.some(m => !m || !['user','assistant','system'].includes(m.role) || typeof m.content !== 'string' || !m.content.trim()) ||
        messages.reduce((length,m) => length + m.content.length, 0) > 16000 ||
        (maxTokens != null && (!Number.isSafeInteger(maxTokens) || maxTokens < 1 || maxTokens > 300))) {
      res.status(400).json({ error: 'messages[] ist erforderlich' });
      return;
    }
    
    const openaiKey = process.env.OPENAI_API_KEY?.trim();
    if (!openaiKey) {
      res.status(500).json({ error: 'OPENAI_API_KEY fehlt' });
      return;
    }

    // Native fetch statt OpenAI SDK
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      signal: AbortSignal.timeout(30000),
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${openaiKey}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        messages: messages.map((m: any) => ({ role: m.role, content: m.content })),
        max_tokens: maxTokens || 300,
        temperature: temperature ?? 0.6,
      }),
    });
    
    if (!response.ok) {
      throw new Error('LLM provider request failed');
    }
    
    const data: any = await response.json();
    const answer = (data?.choices?.[0]?.message?.content || '').trim();
    
    res.status(200).json({ answer });
  } catch {
    res.status(500).json({error: 'LLM Fehler'});
  }
});

/**
 * Talking-Head: Jobs anlegen / Status / Callback
 * Firestore: collection 'renderJobs/{jobId}'
 */
export const createTalkingHeadJob = functions
  .region('us-central1')
  .https.onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
      try {
        if (req.method !== 'POST') {
          res.status(405).json({ error: 'Nur POST Requests erlaubt' });
          return;
        }
        const { imageUrl, audioUrl, preset, userId, avatarId } = req.body || {};
        if (!await authorizeAvatar(req,res,userId,avatarId)) return;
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
        } as any;
        await doc.set(job);

        // Job wird direkt in Firestore gespeichert

        res.status(200).json({ jobId });
      } catch (error) {
        console.error('createTalkingHeadJob Fehler');
        res.status(500).json({ error: 'Job-Erstellung fehlgeschlagen' });
      }
    });
  });

export const talkingHeadStatus = functions
  .region('us-central1')
  .https.onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
      try {
        const jobId = (req.query.jobId as string) || (req.body && req.body.jobId);
        if (typeof jobId !== 'string' || !/^[a-zA-Z0-9]{20}$/.test(jobId)) { res.sendStatus(400); return; }
        const db = admin.firestore();
        const snap = await db.collection('renderJobs').doc(jobId).get();
        if (!snap.exists) { res.status(404).json({ error: 'Job nicht gefunden' }); return; }
        if (!await authorizeAvatar(req,res,snap.get('userId'),snap.get('avatarId'))) return;
        res.status(200).json(snap.data());
      } catch (e) {
        res.status(500).json({ error: 'Status-Fehler' });
      }
    });
  });

export const talkingHeadCallback = functions
  .region('us-central1')
  .https.onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
      try {
        if (req.method !== 'POST') { res.status(405).json({ error: 'Nur POST' }); return; }
        const { jobId, status, progress, outputUrl, error } = req.body || {};
        if (!await authorizedMaintenance(req,res)) return;
        if (typeof jobId !== 'string' || !/^[a-zA-Z0-9]{20}$/.test(jobId)) { res.sendStatus(400); return; }
        const db = admin.firestore();
        const ref = db.collection('renderJobs').doc(jobId);
        const update: any = { updatedAt: admin.firestore.FieldValue.serverTimestamp() };
        if (status) update.status = status;
        if (typeof progress === 'number') update.progress = progress;
        if (outputUrl) update.outputUrl = outputUrl;
        if (error) update.error = error;
        await db.runTransaction(async tx => {
          const job = await tx.get(ref);
          if (!job.exists || job.get('type') !== 'talking_head') throw Error('Unknown render job');
          if (['completed','failed','cancelled'].includes(job.get('status'))) return;
          const avatar = await tx.get(db.collection('avatars').doc(job.get('avatarId')));
          if (!avatar.exists || avatar.get('userId') !== job.get('userId') || avatar.get('deleting')) {
            throw Error('Render owner unavailable');
          }
          tx.update(ref,update);
        });
        res.status(200).json({ ok: true });
      } catch (e) {
        console.error('Callback Fehler');
        res.status(500).json({ error: 'Callback-Fehler' });
      }
    });
  });

/**
 * RAG-System: Verarbeitet hochgeladene Dokumente
 */
export const processDocument = functions
  .region('us-central1')
  .runWith({
    timeoutSeconds: documentImportSeconds,
    memory: '1GB',
    secrets: ['PINECONE_API_KEY','OPENAI_API_KEY'],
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
        
        if (!userId || !documentId || !content || !metadata) {
          res.status(400).json({ error: 'userId, documentId, content und metadata sind erforderlich' });
          return;
        }

        if (avatarId != null ? !await authorizeAvatar(req, res, userId, avatarId) : !await verifiedCaller(req, res, userId)) return;
        const write=()=>new RAGService().processUploadedDocument(userId, documentId, content, {...metadata,userId}, avatarId);
        if(!await runAccountDocumentImport(userId,write,avatarId)){res.sendStatus(403);return;}

        res.status(200).json({
          success: true,
          message: 'Dokument erfolgreich verarbeitet',
          documentId,
        });

      } catch {
        res.status(500).json({error: 'Dokument-Verarbeitung fehlgeschlagen'});
      }
    });
  });

/**
 * RAG-System: Generiert KI-Avatar Antwort
 */
export const generateAvatarResponse = functions
  .region('us-central1')
  .runWith({
    timeoutSeconds: 300,
    memory: '1GB',
    secrets: ['PINECONE_API_KEY','MISTRAL_API_KEY','OPENAI_API_KEY','GOOGLE_CSE_API_KEY','GOOGLE_CSE_CX'],
  })
  .https
  .onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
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
        const access = avatarId != null ? await authorizeAvatar(req, res, userId, avatarId) : undefined;
        if (avatarId != null ? !access : !await verifiedCaller(req, res, userId)) return;
        if (avatarId == null && (await admin.firestore().doc('accountErasures/'+userId).get()).exists) {
          res.sendStatus(403); return;
        }
        const ragService = new RAGService();
        const response = await ragService.generateAvatarResponse({
          userId, avatarId,
          avatarProfile: avatarProfileFacts(access?.avatar.data()),
          query,
          context,
          maxTokens,
          temperature,
        });

        res.status(200).json(response);

      } catch (error) {
        res.status(500).json({error:'Avatar-Antwort-Generierung fehlgeschlagen'});
      }
    });
  });

/**
 * RAG-System: Validiert System-Status
 */
export const validateRAGSystem = functions
  .region('us-central1')
  .runWith({
    timeoutSeconds: 60,
    memory: '512MB',
    secrets: ['PINECONE_API_KEY','OPENAI_API_KEY'],
  })
  .https
  .onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
      try {
        const ragService = new RAGService();
        if (!await authorizedMaintenance(req, res)) return;
        const isValid = await ragService.validateRAGSystem();

        res.status(200).json({
          success: true,
          ragSystemValid: isValid,
          timestamp: new Date().toISOString(),
        });

      } catch (error) {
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
export const onMediaDeleteCleanup = functions
  .region('us-central1')
  .runWith({failurePolicy: true, timeoutSeconds: 540})
  .firestore.document('avatars/{avatarId}/{collectionId}/{mediaId}')
  .onDelete(async (snap, context) => {
    if (context.params.collectionId === 'galleryUploads' && snap.get('state') === 'cancelled') {
      return cleanupCancelledGalleryUpload(snap, admin.storage().bucket());
    }
    if (context.params.collectionId === 'galleryUploads' && snap.get('state') === 'expired') {
      return resolveAbandonedGalleryUpload(snap, admin.storage().bucket(), Date.parse(context.timestamp), true);
    }
    if (!isMediaCollection(context.params.collectionId)) return;
    await cleanupDeletedMedia(snap, admin.storage().bucket(), Date.parse(context.timestamp));
  });

export const reconcileAbandonedGalleryUploads = functions.region('us-central1')
  .runWith({timeoutSeconds:540})
  .pubsub.schedule('every 24 hours')
  .onRun(async () => {
    await Promise.all([
      reconcileGalleryUploads(admin.firestore(), admin.storage().bucket(), Date.now()),
      reconcileProfileUploads(Date.now()),
    ]);
  });

export const onGalleryUploadCancelled = functions.region('us-central1')
  .runWith({failurePolicy: true, timeoutSeconds: 540})
  .firestore.document('avatars/{avatarId}/galleryUploads/{uploadId}')
  .onUpdate(async change => {
    if (change.before.get('state') !== 'cancelled' && change.after.get('state') === 'cancelled') {
      await cleanupCancelledGalleryUpload(change.after, admin.storage().bucket());
    }
  });

// TTL or a cancelled edit ends an unpublished reservation. The handler is
// restartable and also receives the publication marker when a completed job expires.
export const onMediaRevisionJobWrite = functions
  .region('us-central1')
  .runWith({failurePolicy: true, timeoutSeconds: 540})
  .firestore.document('avatars/{avatarId}/mediaRevisionJobs/{revision}')
  .onWrite((change, context) => {
    if (change.after.exists && !(change.before.get('state') === 'pending' && change.after.get('state') === 'cancelled')) return;
    return cleanupRevisionJob(change.after.exists ? change.after : change.before, admin.storage().bucket(), Date.parse(context.timestamp));
  });

export const onTimelineAssetDelete = functions
  .region('us-central1')
  .runWith({failurePolicy: true, timeoutSeconds: 540})
  .firestore.document('avatars/{avatarId}/playlists/{playlistId}/timelineAssets/{assetId}')
  .onDelete((snap, context) => cleanupDeletedAsset(snap, Date.parse(context.timestamp)));

/**
 * Backfill originalFileName für existierende Medien
 * Extrahiert den Dateinamen aus der URL und setzt ihn in Firestore
 */
export const backfillOriginalFileNames = functions
  .region('us-central1')
  .runWith({ timeoutSeconds: 540, memory: '2GB' })
  .https.onRequest(async (req, res) => {
    return corsHandler(req, res, async () => {
      if (!await authorizedMaintenance(req, res)) return;
      try {
        const db = admin.firestore();
        const avatars = await db.collection('avatars').get();
        const results: any[] = [];
        let updated = 0;
        let skipped = 0;

        for (const avatarDoc of avatars.docs) {
          const avatarId = avatarDoc.id;
          const allMedia = await mediaDocuments(avatarDoc.ref);
          for (const row of allMedia) {
            const mediaId = row.id;
            try {
              const filename = await repairOriginalName(row, admin.storage().bucket().name);
              if (!filename) { skipped++; continue; }
              updated++;
              results.push({avatarId, mediaId, status: 'updated', originalFileName: filename});
            } catch (e: any) {
              results.push({ 
                avatarId, 
                mediaId, 
                status: 'error', 
                error: 'Processing failed'
              });
            }
          }
        }

        res.status(200).json({ 
          success: true, 
          updated,
          skipped,
          total: updated + skipped,
          results: results.slice(0, 100), // Nur erste 100 für Ausgabe
        });
      } catch (e: any) {
        res.status(500).json({ error: 'Processing failed' });
      }
    });
  });

// HTTP Function: Backfill fehlender Firestore-Einträge für Videos in Storage
export const backfillVideoDocuments = functions
  .runWith({ timeoutSeconds: 540, memory: '1GB' })
  .https.onRequest(async (req, res) => {
    const corsHandler = cors({ origin: true });
    corsHandler(req, res, async () => {
      if (!await authorizedMaintenance(req, res)) return;
      try {
        const db = admin.firestore();
        const bucket = admin.storage().bucket();
        const results: any[] = [];
        let created = 0;
        let skipped = 0;

        const avatarsSnapshot = await db.collection('avatars').get();
        for (const avatar of avatarsSnapshot.docs) {
          const repaired = await repairVideoDocuments(avatar, bucket);
          created += repaired.created.length;
          skipped += repaired.skipped;
          for (const item of repaired.created) {
            results.push({avatarId: avatar.id, mediaId: item.id, originalFileName: item.originalFileName, status: 'created'});
          }
        }

        res.status(200).json({
          success: true,
          created,
          skipped,
          total: created + skipped,
          results: results.slice(0, 100),
        });
      } catch (e: any) {
        console.error('Backfill-Fehler');
        res.status(500).json({ error: 'Backfill failed' });
      }
    });
  });

export { extractVideoFrameAtPosition } from './videoPoster';

export { trimVideo } from './trimVideo';
export { finishHeroMp4 } from './heroUpload';
export {submitLegalDeclaration, manageLegalDeclarations} from './legalDeclarations';

// HTTP Function: Generiere Thumbnails für alle Videos ohne thumbUrl
export const generateMissingVideoThumbs = functions
  .runWith({ timeoutSeconds: 540, memory: '2GB' })
  .https.onRequest(async (req, res) => {
    const corsHandler = cors({ origin: true });
    corsHandler(req, res, async () => {
      if (!await authorizedMaintenance(req, res)) return;
      try {
        const db = admin.firestore();
        const results: any[] = [];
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
            if (needsVideoPoster(videoDoc, admin.storage().bucket().name)) {
              try {
                if (!await createVideoThumbFromFirstFrame(videoDoc)) continue;
                processed++;
                results.push({
                  avatarId,
                  mediaId,
                  status: 'success',
                });
              } catch (e: any) {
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

        res.status(200).json({
          success: true,
          processed,
          results: results.slice(0, 100),
        });
      } catch (e: any) {
        console.error('Generate-Thumbnails-Fehler');
        res.status(500).json({ error: 'Thumbnail generation failed' });
      }
    });
  });
