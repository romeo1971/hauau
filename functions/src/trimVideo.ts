import * as functions from 'firebase-functions/v1';
import cors from 'cors';
import ffmpeg from 'fluent-ffmpeg';
import ffmpegPath from 'ffmpeg-static';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as admin from 'firebase-admin';
import { verifiedToken } from './avatarHttpAccess';
import { storageObjectPath } from './mediaDeletion';
import { validMediaId } from './mediaPricing';

const allowCors = cors({ origin: true });

// Keep the binary MP4 response intact. Only the requesting owner can observe
// this attempt, even if a proxy buffers the entire HTTP response.
function trimProgress(uid: string, id: unknown, seconds: number | undefined) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9]{20}$/.test(id)) return;
  const ref = admin.firestore().collection('users').doc(uid).collection('videoTrimProgress').doc(id);
  let lastPercent = 0;
  let lastWrite = Date.now();
  let pending: Promise<void> | undefined;
  let disabled = false;
  return {
    line(line: string) {
      if (disabled || pending) return;
      if (!seconds) {
        // Full conversion has no selected range. Read the input duration
        // from the same FFmpeg process, without launching a separate probe.
        const duration = /^\s*Duration:\s*(\d+):(\d+):([\d.]+)/.exec(line);
        if (duration) seconds = +duration[1] * 3600 + +duration[2] * 60 + +duration[3];
        return;
      }
      const time = /^out_time_us=(\d+)$/.exec(line);
      if (!time) return;
      const percent = Math.floor(Number(time[1]) / (seconds * 10000));
      // Short clips need no status writes. Coalesce longer encodes and
      // reserve completion for the validated MP4 on the client.
      if (percent >= 100 || percent < lastPercent + 5 || Date.now() - lastWrite < 900) return;
      lastPercent = percent;
      lastWrite = Date.now();
      pending = Promise.resolve().then(async () => {
        await ref.set({percent, expiresAt: new Date(lastWrite + 10 * 60 * 1000)});
      }).catch(() => { disabled = true; }).finally(() => { pending = undefined; });
    },
    async close() {
      if (!lastPercent) return;
      await pending;
      await ref.delete().catch(() => {}); // TTL also covers a terminated worker.
    },
  };
}

async function ownsVideo(object: string, uid: string) {
  const parts = object.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || part.includes('\\'))) return false;
  if (parts[0] === 'users') {
    return parts.length >= 5 && parts[1] === uid && parts[2] === 'uploads' && parts[3] === 'videos';
  }
  if (parts[0] !== 'avatars' || !validMediaId(parts[1]) || parts[2] !== 'videos' || parts.length < 4) {
    return false;
  }
  const avatar = await admin.firestore().collection('avatars').doc(parts[1]).get();
  return avatar.get('userId') === uid && avatar.get('deleting') !== true;
}

export const trimVideo = functions
  .runWith({ timeoutSeconds: 180, memory: '2GB' })
  .https.onRequest((req, res) => {
    allowCors(req, res, async () => {
      if (req.method !== 'POST') { res.sendStatus(405); return; }
      const user = await verifiedToken(req, res);
      if (!user) return;
      const { video_url, start_time, end_time } = req.body ?? {};
      // A file that the browser cannot decode needs a playable source before
      // the owner can select a range. Keep the existing trim contract otherwise.
      const convert = req.body?.convert_only === true;
      if (typeof video_url !== 'string' || !Number.isFinite(start_time) || start_time < 0 ||
          (convert ? start_time !== 0 || end_time !== undefined :
            !Number.isFinite(end_time) || end_time <= start_time)) {
        res.status(400).json({ error: 'Invalid video URL or trim interval' });
        return;
      }
      let directory: string | undefined;
      let progress: ReturnType<typeof trimProgress>;
      try {
        const bucket = admin.storage().bucket();
        const object = storageObjectPath(video_url, bucket.name);
        if (!object || !await ownsVideo(object, user.uid) ||
            (convert && !/^users\/[^/]+\/uploads\/videos\/trim_[a-zA-Z0-9]{20}$/.test(object))) {
          res.status(403).json({error: 'Video access denied'});
          return;
        }
        directory = await fs.mkdtemp(path.join(os.tmpdir(), 'profile-video-'));
        const src = path.join(directory, 'source');
        const output = path.join(directory, 'trimmed.mp4');
        await bucket.file(object).download({destination: src});
        progress = trimProgress(user.uid, req.body.progress_id, convert ? undefined : end_time - start_time);
        if (ffmpegPath) ffmpeg.setFfmpegPath(ffmpegPath);
        // Even a whole-second boundary may fall between keyframes.
        await new Promise<void>((resolve, reject) => {
          const command = ffmpeg(src)
            .inputOptions(['-protocol_whitelist file', '-format_whitelist mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegvideo,mpegts,asf,flv,ogg,h264,hevc'])
            .videoCodec('libx264').audioCodec('aac')
            .videoFilters('pad=ceil(iw/2)*2:ceil(ih/2)*2')
            .outputOptions(['-movflags +faststart', '-pix_fmt yuv420p']);
          if (progress) {
            command.outputOptions(['-nostats', '-progress pipe:2']).on('stderr', progress.line);
          }
          if (convert) {
            command.outputOptions(['-map 0:V:0', '-map 0:a:0?', '-map_metadata -1', '-map_chapters -1',
              '-fs ' + (50 * 1024 * 1024)]);
          } else {
            command.seekInput(start_time).duration(end_time - start_time);
          }
          command.on('end', () => resolve()).on('error', reject).save(output);
        });
        if (convert && (await fs.stat(output)).size >= 50 * 1024 * 1024) {
          res.status(413).json({error: 'Video too large'});
          return;
        }
        const clip = await fs.readFile(output);
        if (!await ownsVideo(object, user.uid)) {
          res.status(403).json({error: 'Video access denied'});
          return;
        }
        res.status(200).type('video/mp4').attachment('trimmed_video.mp4')
          .send(clip);
      } catch {
        functions.logger.warn('Video trim failed');
        res.status(500).json({ error: 'Video trim failed' });
      } finally {
        if (directory) await fs.rm(directory, { recursive: true, force: true });
        await progress?.close();
      }
    });
  });
