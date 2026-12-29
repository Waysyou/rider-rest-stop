import { cleanAddress, hasAddress, type OrderPlaces } from './order-text.ts';

export type OcrBox = { x0: number; y0: number; x1: number; y1: number };
export type OcrLine = { text: string; bbox: OcrBox };
export type OrderCard = OcrBox & { width: number; heading: OcrBox };

const compact = (text: string) => text.normalize('NFKC').replace(/\s+/g, '');
const deadline = /^(?:.{0,5}剩余)?\d{1,3}分(?:钟)?(?:内|\(|前|后|(?=送达)|$)/;
const endOfAddress = /^(?:商品清单|物品清单|订单信息|订单备注|顾客备注|商家备注|商家已确认|联系商家|联系顾客|订单编号|配送服务|配送要求|配送备注|上报到店|我已取货|我已送达|接单设置|刷新列)/;
const height = ({ y0, y1 }: OcrBox) => y1 - y0;

export function locateOrderCards(lines: OcrLine[], width: number, imageHeight: number): OrderCard[] {
  const headings = lines.filter((line) => deadline.test(compact(line.text)))
    .map(({ bbox }) => bbox).sort((a, b) => a.x0 - b.x0);
  const columns: OcrBox[][] = [];
  for (const heading of headings) {
    const current = columns.at(-1);
    if (current && heading.x0 - current[0].x0 < width * 0.23) current.push(heading);
    else columns.push([heading]);
  }

  return columns.flatMap((column, index) => {
    const x0 = Math.max(0, Math.round(column[0].x0 - width * .045));
    const x1 = index + 1 === columns.length ? width : Math.round(columns[index + 1][0].x0 - width * .025);
    const columnWidth = x1 - x0;
    const ordered = column.sort((a, b) => a.y0 - b.y0);
    const cards = ordered.filter((item, i) => i === 0 || item.y0 - ordered[i - 1].y0 > 1.2 * height(item));

    return cards.map((heading, i) => {
      const meta = lines.filter((line) => line.bbox.x0 >= x0 && line.bbox.x0 < x1
        && line.bbox.y0 > heading.y1 + columnWidth * .22 && endOfAddress.test(compact(line.text)))
        .reduce((top, line) => Math.min(top, line.bbox.y0), imageHeight);
      const y1 = Math.min(imageHeight, meta, cards[i + 1]?.y0 ?? imageHeight, heading.y1 + columnWidth * .79);
      return { x0, y0: Math.ceil(heading.y1 + columnWidth * .02), x1, y1: Math.floor(y1), width: columnWidth, heading };
    }).filter((card) => card.y1 - card.y0 > columnWidth * .12);
  }).sort((a, b) => a.x0 - b.x0 || a.y0 - b.y0);
}

const ignore = /^(?:地址指引|找店指引|导航|距[离取送]|联系|拨打|配送|剩余|请在|商品|物品|顾客备注|备注|易碎|新手|奖励|抢单|接受转单|需要转单|热门路线|顺路|我已|上报|转单|离我|看地图|商[家户]已|零售|合计|还剩|订单|刷新列|接单设置|\d{1,3}(?:\.\d+)?(?:km|m|米|公里)$)/i;
const privateSuffix = /[（(]?(?:[0-9]*[层房室栋单元]+)?[\s*#×x]+[层房室栋号)）\s*#×x]*$/i;

export function usableRow(text: string) {
  const normalized = text.normalize('NFKC')
    .replace(/^[^\p{Script=Han}\dA-Za-z]+|[@↗➜]+$/gu, '');
  const significant = compact(normalized).replace(/^[A-Za-z]+(?=[\p{Script=Han}])/u, '');
  if (ignore.test(significant) || /(?:路线|指引)$|门路线|(?:客户|顾客|收货人|配送员)[:：]/.test(significant)) return '';
  const value = cleanAddress(normalized
    .replace(/([\p{Script=Han}])[ \t]+(?=[\p{Script=Han}])/gu, '$1')
    .replace(privateSuffix, ''));
  const count = value.match(/\p{Script=Han}/gu)?.length ?? 0;
  if (count < 1) return '';
  return value;
}

function joinRows(rows: string[]) {
  const values = rows.filter(Boolean);
  return values.join(' ').replace(/\s+([)）])/g, '$1')
    .replace(/(?<=[\p{Script=Han}\d])-\s+(?=[\p{Script=Han}\d])/gu, '-').slice(0, 60).trim();
}

export function readAddressBlock(text: string, role: keyof OrderPlaces) {
  const values = text.split(/\r?\n/).map(usableRow).filter(Boolean);
  const start = values.findIndex((line) => (line.match(/\p{Script=Han}/gu)?.length ?? 0) >= 2 &&
    (role === 'origin' || hasAddress(line)));
  if (start < 0) return '';
  const rows = values.slice(start, start + 2);
  if (role === 'destination') return joinRows(rows).replace(/[\s.。，,]+(?:栋|单元|层|室|房)[^\p{Script=Han}]*$/u, '').trim();
  return joinRows(rows);
}

export function splitAddressRows(lines: OcrLine[]): OrderPlaces {
  const rows = lines.slice().sort((a, b) => a.bbox.y0 - b.bbox.y0).flatMap((line) => {
    const value = usableRow(line.text);
    return value ? [{ value, bbox: line.bbox }] : [];
  });
  const originIndex = rows.findIndex(({ value }, index) => (value.match(/\p{Script=Han}/gu)?.length ?? 0) >= 4
    && (hasAddress(value) || hasAddress(rows[index + 1]?.value ?? '')));
  if (originIndex < 0) return { origin: '', destination: '' };
  const origin = rows[originIndex];
  const remainder = rows.slice(originIndex + 1);
  const nextBlock = remainder.findIndex(({ value, bbox }, index) => {
    if (index === 0 || !hasAddress(value) || (value.match(/\p{Script=Han}/gu)?.length ?? 0) < 4) return false;
    const previous = remainder[index - 1];
    return height(bbox) > height(previous.bbox) * 1.14 && height(bbox) > height(origin.bbox) * .67;
  });
  if (nextBlock < 0) return { origin: origin.value.slice(0, 60), destination: '' };
  return {
    origin: joinRows([origin.value, ...remainder.slice(0, nextBlock).map(({ value }) => value)]),
    destination: joinRows(remainder.slice(nextBlock, nextBlock + 2).map(({ value }) => value)),
  };
}
