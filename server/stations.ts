import type { Point, Station } from '../shared/model.ts';

export type StationRecord = Station & { location: { keyword: string; tokens: string[] } | Point };
const daily = [0, 1, 2, 3, 4, 5, 6];

export const stations: StationRecord[] = [
  {
    id: 'wanda', name: '高新万达智慧工会户外驿站',
    address: '郑州高新区万达广场 1 号门西南角',
    facilities: ['water', 'rest', 'phone', 'swap'], hours: [],
    location: { keyword: '郑州高新区万达广场工会驿站', tokens: ['万达广场', '工会驿站'] },
    source: { title: '高新区管委会转载中国新闻网报道', url: 'https://www.zzgx.gov.cn/mtgz/9709357.jhtml', date: '2025-11-05' },
    notes: '公开报道记录了换电设备。当前营业时段、换电品牌和可用性待核实。',
  },
  {
    id: 'porridge', name: '百家姓爱心粥屋工会驿站',
    address: '郑州高新区国家广告产业园 3 号楼，科学大道 57 号',
    facilities: ['water', 'rest'],
    hours: [{ days: daily, from: '05:00', until: '12:00' }, { days: daily, from: '13:00', until: '24:00' }],
    location: { keyword: '郑州高新区科学大道百家姓爱心粥工会驿站', tokens: ['百家姓', '爱心粥', '工会驿站'] },
    source: { title: '高新区管委会转载河南工人日报报道', url: 'https://www.zzgx.gov.cn/qndt/10272201.jhtml', date: '2026-09-28' },
    hoursSource: { title: '高新区爱心驿站点位名录第 20 项', url: 'https://www.zzgx.gov.cn/u/cms/zzgx/202406/14194128rmhq.jpg', date: '2024-06-14' },
    notes: '每日 05:00–12:00、13:00–24:00，按 2024 年公示时段估算。',
  },
  {
    id: 'wangwu', name: '王屋路工会驿站', address: '高新区华强城市广场小区 2 期王屋路',
    facilities: ['water', 'rest', 'phone'], hours: [{ days: daily, from: '12:00', until: '24:00' }],
    location: { keyword: '郑州高新区华强商圈王屋路工会驿站', tokens: ['王屋路工会驿站'] },
    source: { title: '高新区公开名录及活动报道', url: 'https://www.zzgx.gov.cn/mtgz/10272230.jhtml', date: '2026-09-28' },
    hoursSource: { title: '高新区爱心驿站点位名录第 40 项', url: 'https://www.zzgx.gov.cn/u/cms/zzgx/202406/14194149pskb.jpg', date: '2024-06-14' },
    notes: '每日 12:00–24:00，按 2024 年公示时段估算。算路使用高德标注的王屋路与汾河路口站点。',
  },
];
