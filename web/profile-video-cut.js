let library;

// Use the encoder shipped with video_trimmer. A cut may only copy packets
// when their start matches the selection, otherwise it must decode the GOP.
export async function cutProfileVideo(source, url, startMs, endMs, progress, signal) {
  if (!library) {
    const moduleUrl = URL.createObjectURL(new Blob([source], {type: 'text/javascript'}));
    library = import(moduleUrl).catch(error => {
      library = undefined;
      throw error;
    }).finally(() => URL.revokeObjectURL(moduleUrl));
  }
  const mb = await library;
  const file = await (await fetch(url, {signal})).blob();
  const input = new mb.Input({formats: mb.ALL_FORMATS, source: new mb.BlobSource(file)});
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('Missing video track');
    const start = startMs / 1000;
    const key = await new mb.EncodedPacketSink(track).getKeyPacket(start, {verifyKeyPackets: true});
    const output = new mb.Output({format: new mb.Mp4OutputFormat(), target: new mb.BufferTarget()});
    const conversion = await mb.Conversion.init({
      input, output,
      trim: {start, end: endMs / 1000},
      // Shrinking packet-copy can drop the entire video after its last keyframe.
      video: {forceTranscode: !key || key.timestamp !== start},
      // AAC frames span 1024 samples (up to 32 ms at 32–48 kHz).
      // An arbitrary slider position rarely lands on a packet boundary.
      // Keep complete packets inside the selection even without AudioEncoder.
      // The explicit keyframe check above still protects the video start.
      copy: {
        boundaryPolicy: 'shrink',
        // Budget at most half the editor's 10% margin per edge for short cuts.
        boundaryTolerance: Math.min(0.032, (endMs - startMs) / 1000 * 0.05),
      },
    });
    if (!conversion.isValid ||
        conversion.discardedTracks.some(({track}) => track.type === 'audio' || track.type === 'video')) {
      throw new Error('Unsupported clip tracks');
    }
    signal?.throwIfAborted();
    const stop = () => conversion.cancel().catch(() => {});
    signal?.addEventListener('abort', stop, {once:true});
    try {
      conversion.onProgress = progress;
      await conversion.execute();
      signal?.throwIfAborted();
    } finally {
      signal?.removeEventListener('abort', stop);
    }
    return new Uint8Array(output.target.buffer);
  } finally {
    input.dispose();
  }
}
