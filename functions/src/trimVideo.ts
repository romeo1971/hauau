import * as functions from 'firebase-functions/v1';
import cors from 'cors';
import ffmpeg from 'fluent-ffmpeg';
import ffmpegPath from 'ffmpeg-static';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';

const allowCors = cors({ origin: true });

export const trimVideo = functions
  .runWith({ timeoutSeconds: 180, memory: '2GB' })
  .https.onRequest((req, res) => {
    allowCors(req, res, async () => {
      const { video_url, start_time, end_time } = req.body ?? {};
      if (typeof video_url !== 'string' || !Number.isFinite(start_time) ||
          !Number.isFinite(end_time) || start_time < 0 || end_time <= start_time) {
        res.status(400).json({ error: 'Invalid video URL or trim interval' });
        return;
      }
      let directory: string | undefined;
      try {
        directory = await fs.mkdtemp(path.join(os.tmpdir(), 'profile-video-'));
        const src = path.join(directory, 'source');
        const output = path.join(directory, 'trimmed.mp4');
        const source = await fetch(video_url);
        if (!source.ok) throw new Error('Video download failed (' + source.status + ')');
        await fs.writeFile(src, Buffer.from(await source.arrayBuffer()));
        if (ffmpegPath) ffmpeg.setFfmpegPath(ffmpegPath);
        // Even a whole-second boundary may fall between keyframes.
        await new Promise<void>((resolve, reject) => {
          ffmpeg(src).seekInput(start_time).duration(end_time - start_time)
            .videoCodec('libx264').audioCodec('aac')
            .videoFilters('pad=ceil(iw/2)*2:ceil(ih/2)*2')
            .outputOptions(['-movflags +faststart', '-pix_fmt yuv420p'])
            .on('end', () => resolve()).on('error', reject).save(output);
        });
        res.status(200).type('video/mp4').attachment('trimmed_video.mp4')
          .send(await fs.readFile(output));
      } catch (error) {
        functions.logger.warn('Video trim failed', error instanceof Error ? error.message : 'unknown');
        res.status(500).json({ error: 'Video trim failed' });
      } finally {
        if (directory) await fs.rm(directory, { recursive: true, force: true });
      }
    });
  });
