import {Bucket} from '@google-cloud/storage';
import {HttpsError} from 'firebase-functions/v2/https';
import {execFile} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import ffmpeg from 'ffmpeg-static';

export const maxSingleMs = 600_000;
const run = promisify(execFile);
const invalid = () => new HttpsError('failed-precondition', 'Unreadable track.', {reason:'track-format'});
export const trackTooLong = () => new HttpsError('failed-precondition', 'Maximum track length is 10 minutes.', {reason:'track-duration'});

/** Measure the end of the last playable packet, including its samples. Container headers
 * and FFmpeg progress time can respectively overestimate and miss the final partial packet. */
export async function inspectTrackFile(path: string, video: boolean, silentVideoAllowed=false): Promise<number> {
  if (!ffmpeg) throw new Error('Missing media decoder');
  let output: string;
  try {
    const result = await run(ffmpeg, ['-nostdin','-v','error','-xerror','-max_alloc','67108864',
      '-protocol_whitelist','file','-format_whitelist','mp3,wav,aac,ogg,flac,matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,aiff,asf,avi,mpeg,mpegts,amr,caf,ac3,eac3',
      '-threads','1','-i',path,'-map',silentVideoAllowed?'0:a?':'0:a','-map',video ? '0:V' : '0:V?','-c:v','copy',
      '-c:a','pcm_u8','-ac','1','-af','asetnsamples=n=32768:p=0','-f','framecrc','pipe:1'],
      {timeout:45_000,killSignal:'SIGKILL',maxBuffer:12*1024*1024});
    output = result.stdout;
  } catch (error) {
    if (typeof (error as NodeJS.ErrnoException).code === 'string') throw error;
    throw invalid();
  }
  const bases = new Map<number, [number,number]>();
  const ends = new Map<number,number>();
  const mediaStreams = new Set<number>();
  const variableVideo = new Set<number>();
  for (const row of output.split('\n')) {
    const base = /^#tb (\d+): (\d+)\/(\d+)$/.exec(row);
    if (base) bases.set(+base[1], [+base[2], +base[3]]);
    const streamHeader = /^#media_type (\d+): (audio|video)$/.exec(row);
    if (streamHeader) {
      mediaStreams.add(+streamHeader[1]);
      if (silentVideoAllowed && streamHeader[2] === 'video') variableVideo.add(+streamHeader[1]);
    }
    if (!/^\d+,/.test(row)) continue;
    const [stream,,pts,duration] = row.split(',',4).map(Number);
    const tb = bases.get(stream);
    // Browser MediaRecorder may leave intermediate video packet durations unset.
    // Their following presentation timestamps still delimit the actual frames.
    if (!tb || !Number.isSafeInteger(pts) || !Number.isSafeInteger(duration) ||
        duration < 0 || (duration === 0 && !variableVideo.has(stream))) throw invalid();
    const end = (pts+duration)*tb[0]*1000/tb[1];
    if (end > maxSingleMs) throw trackTooLong();
    ends.set(stream,Math.max(ends.get(stream) ?? 0,end));
  }
  if (!mediaStreams.size || [...mediaStreams].some(id=>!ends.get(id))) throw invalid();
  return Math.ceil(Math.max(...ends.values()));
}

export async function inspectStoredTrack(bucket: Bucket, path: string, generation: string, size: number, video=false) {
  if (!Number.isSafeInteger(size) || size<=0 || size>=50*1024*1024) throw invalid();
  const dir = await mkdtemp(join(tmpdir(),'hauau-track-'));
  try {
    const original = join(dir,'original');
    await bucket.file(path,{generation}).download({destination:original});
    return await inspectTrackFile(original,video);
  } finally {
    await rm(dir,{recursive:true,force:true});
  }
}
