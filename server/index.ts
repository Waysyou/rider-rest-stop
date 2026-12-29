import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { resolve } from 'node:path';
import { z } from 'zod';
import type { Journey } from '../shared/model.ts';
import { coordinateText, createAmap, createTtlCache, planJourney } from './amap.ts';
import { requestSchema, staticMapUrl } from './static-map.ts';

const webKey = process.env.AMAP_WEB_KEY?.trim();
const qianyuKey = process.env.QIANYU_API_KEY?.trim();
const staticKey = process.env.AMAP_STATIC_KEY?.trim() || webKey;
const amap = qianyuKey || webKey ? createAmap(qianyuKey, webKey) : null;
const cachedJourney = createTtlCache<Omit<Journey, 'origin' | 'destination'>>(100);
const app = express();
app.disable('x-powered-by');
const proxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 0);
if (Number.isInteger(proxyHops) && proxyHops > 0) app.set('trust proxy', proxyHops);


app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.use('/api', express.json({ limit: '16kb' }));
const invalidBody: express.ErrorRequestHandler = (err, _req, res, _next) => {
  res.status(err.status === 413 ? 413 : 400).json({ error: '请求格式或大小不符合要求。' });
};
app.use('/api', invalidBody);

const place = z.object({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(160),
  address: z.string().max(250),
  position: z.tuple([z.number().min(73).max(136), z.number().min(18).max(54)]),
});
const planInput = z.object({ origin: place, destination: place });
const keywordInput = z.object({ keyword: z.string().trim().min(2).max(60) });

app.get('/api/config', (_req, res) => {
  res.json({ live: Boolean(amap),
    staticMap: Boolean(staticKey), vehicle: webKey ? 'ebike' : 'bicycle' });
});
function quota(limit: number) {
  return rateLimit({ windowMs: 60_000, limit, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: '查询过于频繁。请过一分钟再试。' } });
}

app.post('/api/places', quota(20), async (req, res) => {
  const input = keywordInput.safeParse(req.body);
  if (!input.success) { res.status(400).json({ error: '请输入 2–60 个字符的地点名称。' }); return; }
  if (!amap) { res.status(503).json({ error: '高德实时服务尚未配置。可先体验交互样例。' }); return; }
  try {
    res.json({ places: await amap.search(input.data.keyword) });
  } catch (error) {
    const message = error instanceof Error && /^高德/.test(error.message) ? error.message : '地点查询未完成。请重试。';
    res.status(502).json({ error: message });
  }
});

app.post('/api/journey', quota(6), async (req, res) => {
  const input = planInput.safeParse(req.body);
  if (!input.success) { res.status(400).json({ error: '请选择有效起点和终点。' }); return; }
  if (!amap) { res.status(503).json({ error: '高德实时服务尚未配置。可先体验交互样例。' }); return; }
  const { origin, destination } = input.data;
  if (origin.position.every((value, index) => value === destination.position[index])) {
    res.status(400).json({ error: '起点和终点相同。请选择另一个地点。' }); return;
  }
  try {
    const key = `${coordinateText(origin.position, 4)};${coordinateText(destination.position, 4)}`;
    const journey = await cachedJourney(key, async () => {
      const { mode, direct, stops, incomplete } = await planJourney(origin, destination, amap.search, amap.route, amap.around);
      return { mode, direct, stops, incomplete };
    });
    res.json({ ...journey, origin, destination });
  } catch (error) {
    const message = error instanceof Error && /^高德/.test(error.message) ? error.message : '路线计算未完成。请重试。';
    res.status(502).json({ error: message });
  }
});

app.post('/api/map', quota(36), async (req, res) => {
  const input = requestSchema.safeParse(req.body);
  if (!input.success) { res.sendStatus(400); return; }
  if (!staticKey) { res.sendStatus(503); return; }
  try {
    const response = await fetch(staticMapUrl(input.data, staticKey), {
      redirect: 'error', signal: AbortSignal.timeout(9000),
    });
    const type = response.headers.get('content-type')?.split(';')[0];
    if (!response.ok || (type !== 'image/png' && type !== 'image/jpeg')) { res.sendStatus(502); return; }
    res.type(type).send(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.sendStatus(502);
  }
});

app.use('/api', (_req, res) => { res.status(404).json({ error: '接口不存在。' }); });

// Serve the OCR engine and language models from the same origin as the page.
const ocrCache = { maxAge: '1d' };
app.use('/ocr-assets/core', express.static(resolve('node_modules/tesseract.js-core'), ocrCache));
app.get('/ocr-assets/worker.min.js', (_req, res) => {
  res.sendFile(resolve('node_modules/tesseract.js/dist/worker.min.js'), ocrCache);
});
for (const lang of ['chi_sim', 'eng']) {
  app.get(`/ocr-assets/lang/${lang}.traineddata.gz`, (_req, res) => {
    res.type('application/octet-stream').sendFile(
      resolve(`node_modules/@tesseract.js-data/${lang}/4.0.0_best_int/${lang}.traineddata.gz`), ocrCache,
    );
  });
}

if (process.argv.includes('--production')) {
  app.use(express.static(resolve('dist')));
  app.get('/', (_req, res) => { res.sendFile(resolve('dist/index.html')); });
} else {
  const { createServer } = await import('vite');
  const vite = await createServer({ server: { middlewareMode: true, hmr: false } });
  app.use(vite.middlewares);
}

const port = Number(process.env.PORT || 4178);
const host = process.env.HOST || '127.0.0.1';
app.listen(port, host, () => {
  console.log(`顺路歇一站 · http://${host}:${port} · ${amap ? '已配置高德实时服务' : '交互样例'}`);
});
