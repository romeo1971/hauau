// Only loaded for HEIF input. Prefer the browser's decoder on Apple devices.
export async function decodeProfileHeif(bytes, maxEdge) {
  const file = new Blob([bytes], {type: 'image/heic'});
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch (_) {
    const {heicTo} = await import('./vendor/heic-to-1.6.7/heic-to.js');
    bitmap = await heicTo({blob: file, type: 'bitmap'});
  }

  const canvas = document.createElement('canvas');
  try {
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw new Error('HEIF image conversion failed');
    return new Uint8Array(await png.arrayBuffer());
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 1;
  }
}
