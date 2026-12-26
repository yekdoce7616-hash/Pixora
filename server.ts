import express from 'express';
import type { Request, Response } from 'express';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function getCliArg(flag: string): string | undefined {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === flag && args[i + 1]) return args[i + 1];
    if (arg.startsWith(`${flag}=`)) return arg.slice(flag.length + 1);
  }
  return undefined;
}

const PORT = Number(getCliArg('--port') || process.env.PORT) || 3000;
const HOST = getCliArg('--host') || '0.0.0.0';
const REPLICATE_API_BASE = 'https://api.replicate.com/v1';
// Official nightmareai/real-esrgan version hash on Replicate
const REAL_ESRGAN_VERSION =
  'f121d640bd286e1fdc67f9799164c1d5be36ff74576ee11c803ae5b665dd46aa';
// Official cjwbw/rembg version hash on Replicate
const REMBG_VERSION =
  'fb8af171cfa1616ddcf1242c093f9c46bcada5ad4cf6f2fbe8b81b330ec5c003';

const ALLOWED_IMAGE_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

const PREDICTION_ID_REGEX = /^[a-zA-Z0-9_-]{8,80}$/;

let cachedAi: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  if (!cachedAi) {
    cachedAi = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedAi;
}

function parseDataUrl(dataUrl: unknown): { mimeType: string; base64: string; approxBytes: number } | null {
  if (typeof dataUrl !== 'string') return null;
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!match) return null;
  const mimeType = match[1];
  const base64 = match[2];
  if (!ALLOWED_IMAGE_MIME.has(mimeType)) return null;
  const approxBytes = Math.floor((base64.length * 3) / 4);
  // 12 MB ceiling for API safety
  if (approxBytes === 0 || approxBytes > 12 * 1024 * 1024) return null;
  return { mimeType, base64, approxBytes };
}

function isSafeHttpsUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host.endsWith('.local') ||
      host === '169.254.169.254'
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '18mb' }));

  let replicateAuthCache: { token: string; valid: boolean; checkedAt: number } | null = null;
  async function checkReplicateTokenValid(token: string): Promise<boolean> {
    const now = Date.now();
    if (
      replicateAuthCache &&
      replicateAuthCache.token === token &&
      now - replicateAuthCache.checkedAt < 60_000
    ) {
      return replicateAuthCache.valid;
    }
    try {
      const res = await fetch(`${REPLICATE_API_BASE}/account`, {
        headers: { Authorization: `Token ${token}` },
      });
      const valid = res.ok;
      replicateAuthCache = { token, valid, checkedAt: now };
      return valid;
    } catch {
      // Transient network error: don't falsely mark configured token invalid
      return replicateAuthCache?.token === token ? replicateAuthCache.valid : true;
    }
  }

  // Public capability check — returns booleans only, never secret values
  app.get('/api/ai/status', async (_req: Request, res: Response) => {
    const token = process.env.REPLICATE_API_TOKEN?.trim() || '';
    const replicateConfigured = Boolean(token);
    const replicateTokenValid = replicateConfigured
      ? await checkReplicateTokenValid(token)
      : false;
    const geminiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
    res.json({
      replicateConfigured,
      replicateTokenValid,
      geminiConfigured,
      model: 'nightmareai/real-esrgan',
    });
  });

  // Start a Real-ESRGAN prediction via Replicate API (server-side only)
  app.post('/api/ai/enhance', async (req: Request, res: Response) => {
    const token = process.env.REPLICATE_API_TOKEN?.trim();
    if (!token) {
      res.status(503).json({
        error: 'REPLICATE_NOT_CONFIGURED',
        message:
          'REPLICATE_API_TOKEN is not configured on the server. Add it in Settings > Secrets to run Real-ESRGAN cloud upscaling.',
      });
      return;
    }

    const parsed = parseDataUrl(req.body?.image);
    if (!parsed) {
      res.status(400).json({
        error: 'INVALID_IMAGE',
        message: 'Provide a valid PNG, JPEG, or WEBP base64 data URL under 12 MB.',
      });
      return;
    }

    const scale = Number(req.body?.scale) === 4 ? 4 : 2;
    const faceEnhance = Boolean(req.body?.faceEnhance);

    try {
      const upstream = await fetch(`${REPLICATE_API_BASE}/predictions`, {
        method: 'POST',
        headers: {
          Authorization: `Token ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          version: REAL_ESRGAN_VERSION,
          input: {
            image: `data:${parsed.mimeType};base64,${parsed.base64}`,
            scale,
            face_enhance: faceEnhance,
          },
        }),
      });

      const payload = (await upstream.json()) as Record<string, unknown>;
      if (!upstream.ok) {
        if (upstream.status === 401 || upstream.status === 403) {
          replicateAuthCache = { token, valid: false, checkedAt: Date.now() };
          res.status(401).json({
            error: 'REPLICATE_INVALID_TOKEN',
            message:
              'REPLICATE_API_TOKEN is invalid or expired. Update it in Settings > Secrets, or use the free unlimited enhancer.',
          });
          return;
        }
        const detail =
          typeof payload.detail === 'string'
            ? payload.detail
            : 'Replicate API rejected the upscaling request.';
        res.status(upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502).json({
          error: 'REPLICATE_UPSTREAM_ERROR',
          message: detail,
        });
        return;
      }

      res.status(202).json({
        id: payload.id,
        status: payload.status,
        output: isSafeHttpsUrl(payload.output) ? payload.output : null,
      });
    } catch {
      res.status(502).json({
        error: 'REPLICATE_NETWORK_ERROR',
        message: 'Could not reach the Replicate API. Please try again.',
      });
    }
  });

  // Start a Background Removal prediction via Replicate rembg (server-side only)
  app.post('/api/ai/remove-bg', async (req: Request, res: Response) => {
    const token = process.env.REPLICATE_API_TOKEN?.trim();
    if (!token) {
      res.status(503).json({
        error: 'REPLICATE_NOT_CONFIGURED',
        message:
          'REPLICATE_API_TOKEN is not configured on the server. Add it in Settings > Secrets to enable cloud AI background removal (rembg).',
      });
      return;
    }

    const parsed = parseDataUrl(req.body?.image);
    if (!parsed) {
      res.status(400).json({
        error: 'INVALID_IMAGE',
        message: 'Provide a valid PNG, JPEG, or WEBP base64 data URL under 12 MB.',
      });
      return;
    }

    try {
      const upstream = await fetch(`${REPLICATE_API_BASE}/predictions`, {
        method: 'POST',
        headers: {
          Authorization: `Token ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          version: REMBG_VERSION,
          input: {
            image: `data:${parsed.mimeType};base64,${parsed.base64}`,
          },
        }),
      });

      const payload = (await upstream.json()) as Record<string, unknown>;
      if (!upstream.ok) {
        if (upstream.status === 401 || upstream.status === 403) {
          replicateAuthCache = { token, valid: false, checkedAt: Date.now() };
          res.status(401).json({
            error: 'REPLICATE_INVALID_TOKEN',
            message:
              'REPLICATE_API_TOKEN is invalid or expired. Update it in Settings > Secrets, or use the free AI background remover.',
          });
          return;
        }
        const detail =
          typeof payload.detail === 'string'
            ? payload.detail
            : 'Replicate API rejected the background removal request.';
        res.status(upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502).json({
          error: 'REPLICATE_UPSTREAM_ERROR',
          message: detail,
        });
        return;
      }

      res.status(202).json({
        id: payload.id,
        status: payload.status,
        output: isSafeHttpsUrl(payload.output) ? payload.output : null,
      });
    } catch {
      res.status(502).json({
        error: 'REPLICATE_NETWORK_ERROR',
        message: 'Could not reach the Replicate API. Please try again.',
      });
    }
  });

  // Poll Replicate prediction status
  app.get('/api/ai/predictions/:id', async (req: Request, res: Response) => {
    const token = process.env.REPLICATE_API_TOKEN?.trim();
    if (!token) {
      res.status(503).json({
        error: 'REPLICATE_NOT_CONFIGURED',
        message: 'REPLICATE_API_TOKEN is not configured on the server.',
      });
      return;
    }

    const id = req.params.id;
    if (!id || !PREDICTION_ID_REGEX.test(id)) {
      res.status(400).json({
        error: 'INVALID_PREDICTION_ID',
        message: 'Invalid prediction identifier.',
      });
      return;
    }

    try {
      const upstream = await fetch(`${REPLICATE_API_BASE}/predictions/${encodeURIComponent(id)}`, {
        headers: {
          Authorization: `Token ${token}`,
        },
      });
      const payload = (await upstream.json()) as Record<string, unknown>;
      if (!upstream.ok) {
        res.status(upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502).json({
          error: 'REPLICATE_POLL_ERROR',
          message:
            typeof payload.detail === 'string'
              ? payload.detail
              : 'Failed to retrieve prediction status.',
        });
        return;
      }

      const rawOutput = payload.output;
      let outputUrl: string | null = null;
      if (isSafeHttpsUrl(rawOutput)) {
        outputUrl = rawOutput;
      } else if (Array.isArray(rawOutput) && isSafeHttpsUrl(rawOutput[0])) {
        outputUrl = rawOutput[0];
      }

      res.json({
        id: payload.id,
        status: payload.status,
        output: outputUrl,
        error: typeof payload.error === 'string' ? payload.error : null,
      });
    } catch {
      res.status(502).json({
        error: 'REPLICATE_NETWORK_ERROR',
        message: 'Could not poll prediction status.',
      });
    }
  });

  // Real Gemini Vision advisor for concrete enhancement suggestions & editor slider presets
  app.post('/api/ai/analyze', async (req: Request, res: Response) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_NOT_CONFIGURED',
        message: 'GEMINI_API_KEY is not configured on the server.',
      });
      return;
    }

    const parsed = parseDataUrl(req.body?.image);
    if (!parsed) {
      res.status(400).json({
        error: 'INVALID_IMAGE',
        message: 'Provide a valid PNG, JPEG, or WEBP base64 data URL under 12 MB.',
      });
      return;
    }

    const lang = req.body?.lang === 'en' ? 'en' : 'fa';
    const prompt =
      lang === 'fa'
        ? 'این تصویر را به عنوان یک متخصص روتوش و پردازش تصویر بررسی کن. وضعیت نوردهی، وضوح، نویز و رنگ را کوتاه و دقیق ارزیابی کن. همچنین بهترین تنظیمات عددی برای ویرایشگر عکس (با مقادیر متعادل و طبیعی) و بهترین فرمت خروجی و ضریب بزرگنمایی (2 یا 4) را پیشنهاد بده. تمام متن‌های توضیحی را به فارسی روان بنویس.'
        : 'Inspect this image as a professional photo retouching specialist. Briefly assess exposure, sharpness, noise, and color balance. Recommend natural, balanced numeric adjustment values for the photo editor, plus an optimal export format and upscale factor (2 or 4). Write all text fields in concise English.';

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: [
          {
            type: 'image',
            mime_type: parsed.mimeType,
            data: parsed.base64,
          },
          {
            type: 'text',
            text: prompt,
          },
        ],
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              summary: { type: 'string', description: 'Concise 2-sentence visual assessment.' },
              issues: {
                type: 'array',
                items: { type: 'string' },
                description: 'Up to 3 specific observations about sharpness, light, or noise.',
              },
              recommendedScale: {
                type: 'integer',
                description: 'Recommended upscale multiplier: 2 or 4.',
              },
              recommendedFaceEnhance: {
                type: 'boolean',
                description: 'True only if a clear human face is a main subject.',
              },
              recommendedFormat: {
                type: 'string',
                description: 'Optimal export format: png, jpeg, webp, or svg.',
              },
              adjustments: {
                type: 'object',
                properties: {
                  brightness: { type: 'integer', description: 'Range -20 to 25 (0 is neutral)' },
                  contrast: { type: 'integer', description: 'Range -20 to 30 (0 is neutral)' },
                  saturation: { type: 'integer', description: 'Range -25 to 25 (0 is neutral)' },
                  exposure: { type: 'integer', description: 'Range -20 to 20 (0 is neutral)' },
                  temperature: { type: 'integer', description: 'Range -20 to 20 (0 is neutral)' },
                  sharpen: { type: 'integer', description: 'Range 0 to 40 (0 is neutral)' },
                  vignette: { type: 'integer', description: 'Range 0 to 30 (0 is neutral)' },
                },
                required: [
                  'brightness',
                  'contrast',
                  'saturation',
                  'exposure',
                  'temperature',
                  'sharpen',
                  'vignette',
                ],
              },
            },
            required: [
              'summary',
              'issues',
              'recommendedScale',
              'recommendedFaceEnhance',
              'recommendedFormat',
              'adjustments',
            ],
          },
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({
          error: 'EMPTY_ANALYSIS',
          message: 'Model returned an empty response.',
        });
        return;
      }

      const data = JSON.parse(rawText) as {
        summary: string;
        issues: string[];
        recommendedScale: number;
        recommendedFaceEnhance: boolean;
        recommendedFormat: string;
        adjustments: Record<string, number>;
      };

      const clamp = (val: unknown, min: number, max: number) => {
        const n = Number(val);
        if (!Number.isFinite(n)) return 0;
        return Math.max(min, Math.min(max, Math.round(n)));
      };

      res.json({
        summary: String(data.summary || ''),
        issues: Array.isArray(data.issues) ? data.issues.slice(0, 4).map(String) : [],
        recommendedScale: data.recommendedScale === 4 ? 4 : 2,
        recommendedFaceEnhance: Boolean(data.recommendedFaceEnhance),
        recommendedFormat: ['png', 'jpeg', 'webp', 'svg'].includes(
          String(data.recommendedFormat).toLowerCase()
        )
          ? String(data.recommendedFormat).toLowerCase()
          : 'webp',
        adjustments: {
          brightness: clamp(data.adjustments?.brightness, -30, 30),
          contrast: clamp(data.adjustments?.contrast, -30, 40),
          saturation: clamp(data.adjustments?.saturation, -35, 35),
          exposure: clamp(data.adjustments?.exposure, -25, 25),
          temperature: clamp(data.adjustments?.temperature, -30, 30),
          sharpen: clamp(data.adjustments?.sharpen, 0, 50),
          vignette: clamp(data.adjustments?.vignette, 0, 40),
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Image analysis failed.';
      res.status(502).json({
        error: 'GEMINI_ANALYSIS_ERROR',
        message: msg,
      });
    }
  });

  // Safe image proxy? No open proxy — only Replicate outputs are linked/downloaded directly by browser or via standard fetch.

  // Free Gemini Vision watermark detector returning normalized bounding boxes (0..1000)
  app.post('/api/ai/detect-watermark', async (req: Request, res: Response) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_NOT_CONFIGURED',
        message: 'GEMINI_API_KEY is not configured on the server.',
      });
      return;
    }

    const parsed = parseDataUrl(req.body?.image);
    if (!parsed) {
      res.status(400).json({
        error: 'INVALID_IMAGE',
        message: 'Provide a valid PNG, JPEG, or WEBP base64 data URL under 12 MB.',
      });
      return;
    }

    const lang = req.body?.lang === 'en' ? 'en' : 'fa';
    const prompt =
      lang === 'fa'
        ? 'تمام واترمارک‌ها، لوگوهای نیمه‌شفاف، برچسب‌های گوشه عکس، تاریخ/ساعت دوربین یا متن‌های تبلیغاتی اضافه روی این تصویر را با دقت پیدا کن. برای هر کدام کادر دقیق به صورت مختصات نرمال‌شده از 0 تا 1000 (x, y, width, height) برگردان. فقط موارد واقعی که واترمارک یا برچسب اضافی هستند را گزارش بده و سوژه اصلی عکس را انتخاب نکن. توضیح کوتاه را به فارسی بنویس.'
        : 'Carefully detect all watermarks, translucent logos, corner stamps, camera date/time imprints, or unwanted overlay text on this image. Return tight bounding boxes normalized from 0 to 1000 (x, y, width, height). Only report actual watermarks or overlay stamps—never select the main photo subject. Write the brief summary in English.';

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: [
          {
            type: 'image',
            mime_type: parsed.mimeType,
            data: parsed.base64,
          },
          {
            type: 'text',
            text: prompt,
          },
        ],
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              summary: { type: 'string', description: 'Short 1-sentence summary of detected watermarks.' },
              boxes: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    x: { type: 'integer', description: 'Left edge 0..1000' },
                    y: { type: 'integer', description: 'Top edge 0..1000' },
                    width: { type: 'integer', description: 'Width 1..1000' },
                    height: { type: 'integer', description: 'Height 1..1000' },
                    kind: { type: 'string', description: 'text, logo, stamp, date, or tiled' },
                    label: { type: 'string', description: 'Short label of what was detected' },
                  },
                  required: ['x', 'y', 'width', 'height', 'kind', 'label'],
                },
              },
            },
            required: ['summary', 'boxes'],
          },
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({
          error: 'EMPTY_DETECTION',
          message: 'Model returned an empty response.',
        });
        return;
      }

      const data = JSON.parse(rawText) as {
        summary?: string;
        boxes?: Array<{
          x: number;
          y: number;
          width: number;
          height: number;
          kind: string;
          label: string;
        }>;
      };

      const clamp = (val: unknown, min: number, max: number) => {
        const n = Number(val);
        if (!Number.isFinite(n)) return min;
        return Math.max(min, Math.min(max, Math.round(n)));
      };

      const boxes = (Array.isArray(data.boxes) ? data.boxes : [])
        .slice(0, 24)
        .map((box) => {
          const x = clamp(box.x, 0, 995);
          const y = clamp(box.y, 0, 995);
          const width = clamp(box.width, 4, 1000 - x);
          const height = clamp(box.height, 4, 1000 - y);
          return {
            x,
            y,
            width,
            height,
            kind: String(box.kind || 'text'),
            label: String(box.label || 'watermark'),
          };
        });

      res.json({
        summary: String(data.summary || ''),
        boxes,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Watermark detection failed.';
      res.status(502).json({
        error: 'GEMINI_WATERMARK_ERROR',
        message: msg,
      });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    const noCacheFiles = new Set([
      'index.html',
      'sw.js',
      'registerSW.js',
      'manifest.webmanifest',
    ]);
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (noCacheFiles.has(base)) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'NOT_FOUND' });
        return;
      }
      if (req.path.startsWith('/assets/')) {
        res.status(404).send('Asset not found');
        return;
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });
    // In this environment HMR is disabled and Vite's default client still attempts
    // to open a WebSocket on port 24678; serve the transformed client without connecting.
    app.get('/@vite/client', async (_req: Request, res: Response, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) {
          next();
          return;
        }
        const code = result.code
          .replace('transport.connect(createHMRHandler(handleMessage));', '/* HMR disabled */')
          .replace('wsTransport.send(data);', 'return Promise.resolve();')
          .replace('throw new SendBeforeConnectError("send was called before connect");', 'return;')
          .replace('throw new SendBeforeConnectError("invoke was called before connect");', 'return;');
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(code);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, HOST, () => {
    console.log(`Pixora running on http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
