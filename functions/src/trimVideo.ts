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
      if (typeof video_url !== 'string' || !Number.isFinite(start_time) ||
          !Number.isFinite(end_time) || start_time < 0 || end_time <= start_time) {
        res.status(400).json({ error: 'Invalid video URL or trim interval' });
        return;
      }
      let directory: string | undefined;
      try {
        const bucket = admin.storage().bucket();
        const object = storageObjectPath(video_url, bucket.name);
        if (!object || !await ownsVideo(object, user.uid)) {
          res.status(403).json({error: 'Video access denied'});
          return;
        }
        directory = await fs.mkdtemp(path.join(os.tmpdir(), 'profile-video-'));
        const src = path.join(directory, 'source');
        const output = path.join(directory, 'trimmed.mp4');
        await bucket.file(object).download({destination: src});
        if (ffmpegPath) ffmpeg.setFfmpegPath(ffmpegPath);
        // Even a whole-second boundary may fall between keyframes.
        await new Promise<void>((resolve, reject) => {
          ffmpeg(src)
            .inputOptions(['-protocol_whitelist file', '-format_whitelist mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegvideo,mpegts,asf,flv,ogg,h264,hevc'])
            .seekInput(start_time).duration(end_time - start_time)
            .videoCodec('libx264').audioCodec('aac')
            .videoFilters('pad=ceil(iw/2)*2:ceil(ih/2)*2')
            .outputOptions(['-movflags +faststart', '-pix_fmt yuv420p'])
            .on('end', () => resolve()).on('error', reject).save(output);
        });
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
      }
    });
  });
