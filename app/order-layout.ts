import type { Worker } from 'tesseract.js';
import { locateOrderCards, readAddressBlock, splitAddressRows, type OcrBox, type OrderCard } from '../shared/order-layout.ts';
import { extractOrderPlaces, countPickupHeadings, type OrderPlaces } from '../shared/order-text.ts';

type Badge = OcrBox & { role: 'origin' | 'destination' };

function annotated(r: number, g: number, b: number) {
  return (g > 180 && g > r + 120 && g > b + 120)
    || (b > 185 && g > 125 && r < 60)
    || (r > 210 && g < 45 && b < 55);
}

function crop(image: HTMLCanvasElement, box: OcrBox, contrast: number | false = 100, scaleSmall = true) {
  const result = document.createElement('canvas');
  const width = Math.max(1, box.x1 - box.x0);
  const height = Math.max(1, box.y1 - box.y0);
  const scale = scaleSmall && width < 430 ? 2 : 1;
  const padding = scaleSmall ? 8 : 0;
  result.width = width * scale + 2 * padding;
  result.height = height * scale + 2 * padding;
  const ctx = result.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, result.width, result.height);
  ctx.drawImage(image, box.x0, box.y0, width, height, padding, padding, width * scale, height * scale);
  const pixels = ctx.getImageData(0, 0, result.width, result.height);
  for (let offset = 0; offset < pixels.data.length; offset += 4) {
    const red = pixels.data[offset];
    const green = pixels.data[offset + 1];
    const blue = pixels.data[offset + 2];
    if (annotated(red, green, blue)) pixels.data.fill(255, offset, offset + 3);
    else if (contrast !== false) {
      const gray = red * .3 + green * .59 + blue * .11;
      pixels.data.fill((gray - contrast) * (255 / (220 - contrast)), offset, offset + 3);
    }
  }
  ctx.putImageData(pixels, 0, 0);
  return result;
}

function findGrayDots(rgba: Uint8ClampedArray<ArrayBufferLike>, left: number, width: number, height: number, card: OrderCard) {
  const dots: (OcrBox & { dark: boolean })[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width;) {
      const gray = (column: number) => {
        const position = (y * width + column) * 4;
        const [r, g, b] = [rgba[position], rgba[position + 1], rgba[position + 2]];
        return Math.max(r, g, b) - Math.min(r, g, b) < 18 ? (r + g + b) / 3 : 255;
      };
      if (gray(x) > 233) { x++; continue; }
      const x0 = x++;
      while (x < width && gray(x) <= 233) x++;
      const run = x - x0;
      if (run < Math.max(4, card.width * .009) || run > card.width * .024) continue;
      const a = x0 + left;
      const b = x - 1 + left;
      const row = y + card.y0;
      const match = dots.find((dot) => dot.y1 === row - 1
        && Math.abs(dot.x0 + dot.x1 - a - b) <= card.width * .012);
      if (match) {
        match.x0 = Math.min(match.x0, a);
        match.x1 = Math.max(match.x1, b);
        match.y1 = row;
        match.dark ||= gray(Math.floor((x0 + x - 1) / 2)) < 125;
      } else {
        dots.push({ x0: a, x1: b, y0: row, y1: row, dark: gray(Math.floor((x0 + x - 1) / 2)) < 125 });
      }
    }
  }
  const candidates = dots.filter((dot) => {
    const ratio = (dot.y1 - dot.y0 + 1) / (dot.x1 - dot.x0 + 1);
    return ratio >= .4 && ratio <= 1.35;
  });
  for (const from of candidates) {
    if (!from.dark || from.y0 > card.y0 + card.width * .20) continue;
    const to = candidates.find((dot) => !dot.dark && dot.y0 - from.y1 > card.width * .12
      && dot.y0 - from.y1 < card.width * .52 && Math.abs(dot.x0 + dot.x1 - from.x0 - from.x1) < card.width * .016);
    if (to) return [from, to] as const;
  }
  return undefined;
}

function findBadges(image: HTMLCanvasElement, card: OrderCard): [Badge, Badge] | undefined {
  const left = Math.max(card.x0, Math.floor(card.heading.x0 - card.width * .035));
  const width = Math.min(card.x1 - left, Math.ceil(card.width * .15));
  const height = card.y1 - card.y0;
  if (width <= 0 || height <= 0) return undefined;
  const rgba = image.getContext('2d')!.getImageData(left, card.y0, width, height).data;
  const labels = new Uint8Array(width * height);
  for (let index = 0; index < labels.length; index++) {
    const r = rgba[index * 4];
    const g = rgba[index * 4 + 1];
    const b = rgba[index * 4 + 2];
    const blue = b > 130 && b > g + 17 && b > r + 34;
    const orange = r > 170 && g >= 60 && r > g + 30 && g > b + 32;
    const green = g > r + 32 && g > b + 20 && g > 80;
    labels[index] = green ? 2 : blue || orange ? 1 : 0;
  }
  const badges: Badge[] = [];
  for (let start = 0; start < labels.length; start++) {
    const color = labels[start];
    if (!color) continue;
    const stack = [start];
    labels[start] = 0;
    let x0 = width;
    let x1 = 0;
    let y0 = height;
    let y1 = 0;
    let count = 0;
    while (stack.length) {
      const item = stack.pop()!;
      const x = item % width;
      const y = Math.floor(item / width);
      x0 = Math.min(x, x0);
      x1 = Math.max(x, x1);
      y0 = Math.min(y, y0);
      y1 = Math.max(y, y1);
      count++;
      const neighbours = [x ? item - 1 : -1, x + 1 < width ? item + 1 : -1, item - width, item + width];
      for (const next of neighbours) {
        if (labels[next] !== color) continue;
        labels[next] = 0;
        stack.push(next);
      }
    }
    const wide = x1 - x0 + 1;
    const high = y1 - y0 + 1;
    if (wide < card.width * .024 || wide > card.width * .085 || high / wide < .72 || high / wide > 1.35
      || count / (wide * high) < .39) continue;
    badges.push({ x0: x0 + left, x1: x1 + left, y0: y0 + card.y0, y1: y1 + card.y0, role: color === 1 ? 'origin' : 'destination' });
  }
  for (const from of badges) {
    if (from.role !== 'origin' || from.y0 > card.y0 + card.width * .36) continue;
    const to = badges.find((badge) => badge.role === 'destination' && badge.y0 - from.y1 > card.width * .025
      && badge.y0 - from.y1 < card.width * .53 && Math.abs(badge.x0 - from.x0) < card.width * .025);
    if (to) return [from, to];
  }
  const dots = findGrayDots(rgba, left, width, height, card);
  return dots ? [{ ...dots[0], role: 'origin' }, { ...dots[1], role: 'destination' }] : undefined;
}

function stopAtActionButton(image: HTMLCanvasElement, card: OrderCard): OrderCard {
  const width = card.x1 - card.x0;
  const start = Math.round(card.y0 + width * .23);
  if (start >= card.y1) return card;
  const context = image.getContext('2d')!;
  const colors = context.getImageData(card.x0, start, width, card.y1 - start).data;
  let consecutive = 0;
  for (let y = 0; y < card.y1 - start; y++) {
    let colored = 0;
    for (let x = 0; x < width; x += 2) {
      const index = (y * width + x) * 4;
      const r = colors[index];
      const g = colors[index + 1];
      const b = colors[index + 2];
      if (Math.max(r, g, b) > 165 && Math.max(r, g, b) - Math.min(r, g, b) > 100
        && !annotated(r, g, b)) colored++;
    }
    consecutive = colored > width * .28 ? consecutive + 1 : 0;
    if (consecutive === 4) return { ...card, y1: start + y - 3 };
  }
  return card;
}

function pageLines(data: Awaited<ReturnType<Worker['recognize']>>['data']) {
  return data.blocks?.flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines)) ?? [];
}

async function readCard(image: HTMLCanvasElement, engine: Worker, originalCard: OrderCard): Promise<OrderPlaces> {
  const card = stopAtActionButton(image, originalCard);
  const badges = findBadges(image, card);
  if (badges) {
    const [from, to] = badges;
    const isDot = from.x1 - from.x0 < card.width * .025;
    const left = Math.ceil(Math.max(from.x1, to.x1) + card.width * (isDot ? .035 : .012));
    const origin = await engine.recognize(crop(image, {
      x0: left, x1: card.x1, y0: Math.max(card.y0, from.y0 - (isDot ? card.width * .021 : 5)), y1: to.y0 - (isDot ? 9 : 3),
    }));
    const destination = await engine.recognize(crop(image, {
      x0: left, x1: card.x1, y0: to.y0 - (isDot ? card.width * .027 : 5),
      y1: Math.min(card.y1, to.y1 + card.width * (isDot ? .15 : .09)),
    }, isDot ? 150 : 100));
    return { origin: readAddressBlock(origin.data.text, 'origin'), destination: readAddressBlock(destination.data.text, 'destination') };
  }
  const left = Math.ceil(card.heading.x0 + card.width * (card.width < 550 ? .102 : .056));
  const { data } = await engine.recognize(crop(image, { ...card, x0: left }), {}, { blocks: true });
  return splitAddressRows(pageLines(data));
}

export async function readOrderScreenshot(image: HTMLCanvasElement, engine: Worker): Promise<{
  candidates: OrderPlaces[]; needsSingleOrder?: boolean;
}> {
  const { PSM } = await import('tesseract.js');
  await engine.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
  const cleaned = crop(image, { x0: 0, y0: 0, x1: image.width, y1: image.height }, false, false);
  const { data } = await engine.recognize(cleaned, {}, { blocks: true });
  const lines = pageLines(data);
  let cards = locateOrderCards(lines, image.width, image.height);
  // Marked-up tutorials can obscure one countdown even after the colored boxes are removed.
  if (cards.length === 1 && image.height > image.width * 1.45 && cards[0].y0 > image.height * .43) {
    const original = await engine.recognize(image, {}, { blocks: true });
    cards = locateOrderCards([...lines, ...pageLines(original.data)], image.width, image.height);
  }
  if (cards.length > 5) return { candidates: [], needsSingleOrder: true };
  if (cards.length === 0) {
    // Without card boundaries, repeated pickup headings are unsafe to pair.
    if (countPickupHeadings(data.text) > 1) return { candidates: [], needsSingleOrder: true };
    return { candidates: [extractOrderPlaces(data.text)] };
  }

  await engine.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
  const candidates: OrderPlaces[] = [];
  for (const card of cards) {
    candidates.push(await readCard(image, engine, card));
  }
  if (candidates.length === 1 && !candidates[0].origin && !candidates[0].destination && countPickupHeadings(data.text) < 2) {
    return { candidates: [extractOrderPlaces(data.text)] };
  }
  return { candidates };
}
