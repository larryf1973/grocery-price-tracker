// Free, on-device OCR fallback. Accuracy on faded thermal receipts is limited; expect manual edits.
import { parseReceiptText } from './parser.js';

let workerPromise = null;
async function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker } = await import('https://esm.sh/tesseract.js@7.0.0');
      const w = await createWorker('eng');
      await w.setParameters({ preserve_interword_spaces: '1' });
      return w;
    })();
  }
  return workerPromise;
}

// Greyscale + contrast stretch improves thermal-paper OCR noticeably.
async function preprocess(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 2000 / bmp.width);
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  const ctx = c.getContext('2d');
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  const img = ctx.getImageData(0, 0, c.width, c.height); const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const v = g > 150 ? 255 : g < 90 ? 0 : (g - 90) * 4.25;
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

export async function extractWithTesseract(file) {
  const worker = await getWorker();
  const canvas = await preprocess(file);
  const { data } = await worker.recognize(canvas);
  const r = parseReceiptText(data.text);
  r.ocr_engine = 'tesseract';
  r.ocr_text = data.text;
  return r;
}
