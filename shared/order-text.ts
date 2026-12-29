export type OrderPlaces = { origin: string; destination: string };

const labels = /^\s*(?:[【[(（]\s*)?(取餐地址|取货地址|取件地址|商家地址|取餐地点|取货地点|取餐点|取货点|起点|送餐地址|送达地址|送货地址|收货地址|配送地址|顾客地址|送餐地点|送达地点|送餐点|收货地点|终点|送至|取餐|取货|商家|送达|送餐|收货|取|送)(?:[】\])）])?(?:\s*[:：·-]\s*|\s*)/;
const metadata = /^(?:预计|请于|最晚|单号|订单|配送费|配送时间|下单|取餐码|取货码|备注|联系人|联系电话|电话|手机号|电话联系|联系商家|联系顾客|联系客户|隐私|顾客电话|小票|餐品|商品|件数|距离|合计|实付|支付|完成|确认|骑手|编号|金额|配送中|总价|已送达)/;
const addressHint = /(?:省|市|区|县|路|大道|街|巷|号|小区|广场|商场|店|楼|大厦|园|苑|中心|校区|学校|地铁|站|门|栋|座|公寓|厅|馆|村)/;
const addressLines = /^[\p{L}\p{N}（()\s·\-—、，,/]+$/u;
const ambiguousHeadings = new Set(['取餐', '取货', '送达', '送餐', '收货', '取', '送', '商家']);

export function cleanAddress(value: string) {
  return value
    .replace(/(?:联系电话|手机号|电话|联系人|备注|取餐码|订单号)\s*[:：]?.*$/, '')
    .replace(/[（(\s]*(?:\+?86[\s-]?)?(?:1(?:[\s-]?\d){10}|0\d{2,3}-\d{7,8})[）)\s]*/g, '')
    .replace(/\b1[\d*]{9}\d\b/g, '')
    .replace(/^[\s:：·|、，,;；]+|[\s·|、，,;；]+$/g, '')
    .trim();
}
export function hasAddress(value: string) {
  return addressHint.test(value);
}

export function countPickupHeadings(text: string) {
  return text.normalize('NFKC').split(/\r?\n/).filter((line) =>
    /^(?:[【[(（])?(?:取餐地址|取货地址|取件地址|商家地址|取餐地点|取货地点|取餐点|取货点|起点)(?:[:：】\])）]|$)/.test(line.replace(/\s+/g, '')),
  ).length;
}
function formatLocation(parts: string[]) {
  return parts.join(' ').slice(0, 60).trim();
}

export function extractOrderPlaces(text: string): OrderPlaces {
  const hits: Record<keyof OrderPlaces, string[]> = { origin: [], destination: [] };
  let active: keyof OrderPlaces | undefined;

  const lines = text.normalize('NFKC')
    .replace(/([\p{Script=Han}])[ \t]+(?=[\p{Script=Han}])/gu, '$1')
    .split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

  for (const raw of lines) {
    const heading = raw.match(labels);
    if (heading) {
      const remainder = raw.slice(heading[0].length).replace(/^\s*地址\s*[:：]?\s*/, '').trim();
      const separator = /[:：]|[】\])）]|\s$/.test(heading[0]);
      if (ambiguousHeadings.has(heading[1]) && remainder && !separator && !addressHint.test(remainder)) {
        active = undefined;
        continue;
      }
      if (metadata.test(remainder) || /^\d{1,2}[:：]\d{2}/.test(remainder)) {
        active = undefined;
        continue;
      }
      active = /^(?:取|商家|起点)/.test(heading[1]) ? 'origin' : 'destination';
      const value = cleanAddress(remainder);
      if (value && /\p{Script=Han}/u.test(value) && addressLines.test(value) && !hits[active].includes(value)) {
        hits[active].push(value);
      }
      continue;
    }
    if (!active) continue;
    if (metadata.test(raw) || /^\d{1,2}:\d{2}/.test(raw)) { active = undefined; continue; }
    const value = cleanAddress(raw);
    if (hits[active].length < 2 && addressHint.test(value) && addressLines.test(value) && !hits[active].includes(value)) {
      hits[active].push(value);
    }
  }
  return { origin: formatLocation(hits.origin), destination: formatLocation(hits.destination) };
}
