// The operator's own picture for the banner. It is made smaller right here in the
// browser and stays here: it is never sent anywhere.

/** What a browser can be trusted to keep, in characters: half of the smallest allowance there is, for all of a site's data together. */
const MOST = 1_250_000;
/** Tried in this order until it is small enough: longest side in px, quality. */
const STEPS: [number, number][] = [[2560, 0.86], [2560, 0.72], [1920, 0.8], [1600, 0.72], [1200, 0.7], [800, 0.7]];

export async function readPicture(file: File): Promise<string> {
  const url = URL.createObjectURL(file), img = new Image();
  try {
    img.src = url;
    await img.decode().catch(() => { throw new Error('This browser can’t open that file. A JPEG or PNG picture works everywhere.'); });
    // A drawing without a size of its own gets one
    const w = img.naturalWidth || 1600, h = img.naturalHeight || 400, canvas = document.createElement('canvas'), g = canvas.getContext('2d')!;
    const draw = (side: number) => { const k = Math.min(1, side / Math.max(w, h)); canvas.width = Math.max(1, Math.round(w * k)); canvas.height = Math.max(1, Math.round(h * k)); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, canvas.width, canvas.height); };
    draw(64);
    const seen = g.getImageData(0, 0, canvas.width, canvas.height).data; let clear = false;
    for (let i = 3; i < seen.length; i += 4) if (seen[i] < 250) { clear = true; break; }
    for (const [side, quality] of STEPS) {
      draw(side);
      // Browsers that can't write WebP answer with a PNG instead; that is only right for a picture with see-through parts
      let out = canvas.toDataURL('image/webp', quality);
      if (!out.startsWith('data:image/webp') && !clear) out = canvas.toDataURL('image/jpeg', quality);
      if (out.length <= MOST) return out;
    }
    throw new Error('That picture is too large for a browser to keep.');
  } finally { URL.revokeObjectURL(url); }
}
