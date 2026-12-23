/**
 * Self-hosted nameplate OCR. Uses the local Tesseract binary.
 * No cloud vision API.
 */

const { spawn } = require('child_process');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { parseNameplateText } = require('./nameplateParser');

const TESSERACT_BIN =
  process.env.TESSERACT_BIN ||
  (process.platform === 'darwin' ? '/opt/homebrew/bin/tesseract' : 'tesseract');
const OCR_LANG = process.env.OCR_LANG || 'eng';
const OCR_TIMEOUT_MS = Number(process.env.OCR_TIMEOUT_MS || 20000);

function runTesseract(imagePath) {
  return new Promise((resolve, reject) => {
    const child = spawn(TESSERACT_BIN, [imagePath, 'stdout', '-l', OCR_LANG, '--psm', '6'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      const err = new Error('OCR timed out');
      err.status = 504;
      reject(err);
    }, OCR_TIMEOUT_MS);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      if (err.code === 'ENOENT') {
        const missing = new Error('Tesseract OCR is not installed on this server');
        missing.status = 503;
        reject(missing);
        return;
      }
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        const err = new Error(stderr.trim() || `OCR failed (${code})`);
        err.status = 500;
        reject(err);
        return;
      }
      resolve(stdout);
    });
  });
}

async function getOcrStatus() {
  try {
    await fs.access('/opt/homebrew/bin/tesseract').catch(async () => {
      await fs.access('/usr/bin/tesseract');
    });
    return { ocr_ready: true, engine: 'tesseract', lang: OCR_LANG };
  } catch (_) {
    return new Promise((resolve) => {
      const child = spawn(TESSERACT_BIN, ['--version'], { stdio: ['ignore', 'pipe', 'pipe'] });
      child.on('error', () => resolve({ ocr_ready: false, engine: 'tesseract', lang: OCR_LANG }));
      child.on('close', (code) =>
        resolve({ ocr_ready: code === 0, engine: 'tesseract', lang: OCR_LANG }),
      );
    });
  }
}

async function extractFromImageBuffer(buffer, originalName = 'sticker.jpg') {
  if (!buffer || !buffer.length) {
    const err = new Error('Image file is required');
    err.status = 400;
    throw err;
  }
  if (buffer.length > 8 * 1024 * 1024) {
    const err = new Error('Image must be 8 MB or smaller');
    err.status = 400;
    throw err;
  }

  const ext = path.extname(originalName || '').toLowerCase();
  const safeExt = ['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.tif', '.tiff'].includes(ext)
    ? ext
    : '.jpg';
  const tmp = path.join(os.tmpdir(), `alm-ocr-${Date.now()}-${Math.random().toString(16).slice(2)}${safeExt}`);
  await fs.writeFile(tmp, buffer);
  try {
    const text = await runTesseract(tmp);
    return {
      engine: 'tesseract',
      lang: OCR_LANG,
      ...parseNameplateText(text),
    };
  } finally {
    await fs.unlink(tmp).catch(() => {});
  }
}

module.exports = {
  extractFromImageBuffer,
  getOcrStatus,
};
