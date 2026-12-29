import { useEffect, useRef, useState } from 'react';
import { ImagePlus, LoaderCircle, Upload, X } from 'lucide-react';
import type { Worker } from 'tesseract.js';
import { readOrderScreenshot } from './order-layout.ts';
import type { OrderPlaces } from '../shared/order-text.ts';

const supported = new Set(['image/png', 'image/jpeg', 'image/webp']);
const empty = { origin: '', destination: '' };

export function OrderImport({ onApply }: { onApply: (places: OrderPlaces) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  const worker = useRef<Worker | undefined>(undefined);
  const [draft, setDraft] = useState<OrderPlaces | null>(null);
  const [choices, setChoices] = useState<OrderPlaces[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      void worker.current?.terminate();
      worker.current = undefined;
    };
  }, []);

  async function read(file: File) {
    setDraft(null);
    setChoices([]);
    setMessage('');
    if (!supported.has(file.type) || file.size > 12 * 1024 ** 2) {
      setMessage('请选择 12 MB 以内的 PNG、JPG 或 WebP 截图。');
      return;
    }
    setBusy(true);
    setMessage('正在加载本地识别模型…');
    let engine: Worker | undefined;
    try {
      const bitmap = await createImageBitmap(file);
      let image: HTMLCanvasElement;
      try {
        const factor = Math.min(1, 2560 / Math.max(bitmap.width, bitmap.height));
        image = document.createElement('canvas');
        image.width = Math.max(1, Math.round(bitmap.width * factor));
        image.height = Math.max(1, Math.round(bitmap.height * factor));
        const context = image.getContext('2d');
        if (!context) throw new Error('Image decoding unavailable');
        context.fillStyle = '#fff';
        context.fillRect(0, 0, image.width, image.height);
        context.drawImage(bitmap, 0, 0, image.width, image.height);
      } finally {
        bitmap.close();
      }
      if (!mounted.current) return;
      const { createWorker } = await import('tesseract.js');
      engine = await createWorker(['chi_sim', 'eng'], 1, {
        workerPath: '/ocr-assets/worker.min.js',
        corePath: '/ocr-assets/core',
        langPath: '/ocr-assets/lang',
        workerBlobURL: false,
        logger: ({ status, progress }) => {
          if (!mounted.current || status !== 'recognizing text') return;
          setMessage(`正在识别订单截图 ${Math.round(progress * 100)}%`);
        },
      });
      if (!mounted.current) return;
      worker.current = engine;
      const { candidates, needsSingleOrder } = await readOrderScreenshot(image, engine);
      if (!mounted.current) return;
      if (needsSingleOrder) {
        setDraft(empty);
        setMessage('请上传只含一笔订单的截图，或手动填写地址。');
      } else if (candidates.length > 1) {
        setChoices(candidates);
        setMessage('识别到多笔订单。请选择同一订单的取餐和送达地址。');
      } else {
        const places = candidates[0] ?? empty;
        setDraft(places);
        setMessage(places.origin && places.destination ? '请核对取餐地点和送达地址。'
          : '有地址未识别出来，可以手动补填后使用。');
      }
    } catch {
      if (mounted.current) {
        setDraft(empty);
        setMessage('无法识别这张截图。可以换一张清晰截图，或手动填写地址。');
      }
    } finally {
      if (engine === worker.current || !mounted.current) await engine?.terminate().catch(() => {});
      worker.current = undefined;
      if (mounted.current) setBusy(false);
    }
  }

  return <section className="order-import" aria-label="订单截图识别">
    <input ref={input} type="file" aria-label="上传订单截图" accept="image/png,image/jpeg,image/webp" hidden
      onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file && !busy) void read(file);
      }} />
    <div className="order-toolbar">
      <span className="order-symbol"><ImagePlus size={17} aria-hidden="true" /></span>
      <div className="order-copy"><strong>订单截图识别</strong><small>仅在本机识别取送地址</small></div>
      <button className="order-action" type="button" aria-label={busy ? '正在识别截图' : '上传订单截图'} disabled={busy}
        onClick={() => input.current?.click()}>
        {busy ? <LoaderCircle size={15} className="order-spinner" aria-hidden="true" /> : <Upload size={15} aria-hidden="true" />}
        {busy ? '识别中' : '导入'}
      </button>
    </div>
    {message && <p role="status" className={`order-feedback ${busy ? 'recognizing' : ''}`}>{message}</p>}
    {choices.length > 0 && <div className="order-choices" role="group" aria-label="选择截图中的订单">
      {choices.map((item, index) => <button key={index} className="order-choice" type="button" onClick={() => {
        setDraft(item);
        setChoices([]);
        setMessage('请核对这笔订单的取餐地点和送达地址。');
      }}>
        <strong>订单 {index + 1}</strong>
        <span>取餐 · {item.origin || '待填写'}</span>
        <span>送达 · {item.destination || '待填写'}</span>
      </button>)}
    </div>}
    {draft && <div className="order-review">
      <div className="order-review-heading"><strong>核对识别结果</strong><button type="button" aria-label="关闭识别结果" onClick={() => {
        setDraft(null); setMessage('');
      }}><X size={16} /></button></div>
      <label>取餐地点<input value={draft.origin} maxLength={60} placeholder="输入取餐地址或地标" autoComplete="off" onChange={(event) => {
        setDraft({ ...draft, origin: event.target.value });
      }} /></label>
      <label>送达地址<input value={draft.destination} maxLength={60} placeholder="输入送达地址或地标" autoComplete="off" onChange={(event) => {
        setDraft({ ...draft, destination: event.target.value });
      }} /></label>
      <button type="button" className="order-use" disabled={!draft.origin.trim() && !draft.destination.trim()}
        onClick={() => {
          const places = { origin: draft.origin.trim(), destination: draft.destination.trim() };
          onApply(places);
          setDraft(null);
          setMessage(places.origin && places.destination ? '已填入，请分别搜索并选中地点。'
            : '已填入识别到的地址。请补填空白项，再搜索并确认地点。');
        }}>填入行程</button>
    </div>}
  </section>;
}
