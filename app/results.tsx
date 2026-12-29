import {
  ArrowRight, BatteryCharging, ChevronDown, Clock3, Coffee, Droplet, ExternalLink, Hourglass,
  AlarmClock, MapPin, PlugZap, Route, Store, Timer,
} from 'lucide-react';
import { arrivalLabel, duration, facilities, nextBudget, statusLabels } from '../shared/model.ts';
import type { Criteria, evaluate, Journey } from '../shared/model.ts';

type Stop = ReturnType<typeof evaluate>[number];
export const facilityIcons = { water: Droplet, rest: Coffee, phone: PlugZap, swap: BatteryCharging };
export const maxBudget = 15;

function rideDifference(seconds: number) {
  if (seconds === 0) return '同直达';
  return (seconds > 0 ? '+' : '−') + duration(seconds);
}

function distance(meters: number) {
  return meters >= 1000 ? (meters / 1000).toFixed(2) + ' km' : Math.round(meters) + ' m';
}

export function Comparison({ journey, criteria, selected }: {
  journey: Journey; criteria: Criteria; selected?: Stop;
}) {
  const direct = journey.direct;
  const rest = criteria.stopMinutes * 60;
  const riding = selected ? selected.approach.seconds + selected.onward.seconds : 0;
  const total = selected?.total ?? 0;
  const scale = Math.max(direct.seconds, selected ? total : 0, 1);
  const width = (seconds: number) => ({ width: seconds / scale * 100 + '%' });
  const directArrival = Date.parse(criteria.departure + '+08:00') + direct.seconds * 1000;
  const eta = (epoch: number) => arrivalLabel(epoch, criteria.departure);
  return <section className="panel comparison" aria-labelledby="time-title">
    <div className="panel-header">
      <h2 id="time-title"><Timer />耗时对比</h2>
      {selected && <span className="delta">{rest > 0 && '含停留，'}比直达{total >= direct.seconds ? '多' : '少'} <b>{duration(total - direct.seconds)}</b></span>}
    </div>
    <div className="bars">
      <div className="bar-row">
        <span>直达</span>
        <div className="bar-track" aria-hidden="true"><i className="ride" style={width(direct.seconds)} /></div>
        <b>{duration(direct.seconds)}</b>
        <small>{distance(direct.meters)}</small>
      </div>
      {selected && <div className="bar-row">
        <span>经停</span>
        <div className="bar-track" aria-hidden="true">
          <i className="ride" style={width(Math.min(riding, direct.seconds))} />
          {selected.extra > 0 && <i className="extra" style={width(selected.extra)} />}
          {rest > 0 && <i className="rest" style={width(rest)} />}
        </div>
        <b>{duration(total)}</b>
        <small>{distance(selected.approach.meters + selected.onward.meters)}</small>
      </div>}
    </div>
    {selected ? <>
      <div className="chart-key">
        <span><i className="ride" />骑行 {duration(Math.min(direct.seconds, riding))}</span>
        {selected.extra > 0 && <span><i className="extra" />绕行 {duration(selected.extra)}</span>}
        {rest > 0 && <span><i className="rest" />停留 {duration(rest)}</span>}
      </div>
      <div className="timeline">
        <span>到站<time>{eta(selected.arrival)}</time></span>
        <ArrowRight /><span>离站<time>{eta(selected.arrival + rest * 1000)}</time></span>
        <ArrowRight /><span>到达终点<time>{eta(selected.destinationArrival)}</time></span>
      </div>
    </> : <p className="direct-eta">{Number.isFinite(directArrival) ? '直达预计 ' + eta(directArrival) + ' 到达' : '请补全出发时间'}</p>}
  </section>;
}

export function DeliveryWindow({ journey, criteria, selected, onChange }: {
  journey: Journey; criteria: Criteria; selected?: Stop; onChange: (minutes?: number) => void;
}) {
  const minutes = criteria.remainingMinutes;
  const durationSeconds = selected?.total ?? journey.direct.seconds;
  const margin = minutes === undefined ? undefined : minutes * 60 - durationSeconds;
  const departure = Date.parse(criteria.departure + '+08:00');
  const deadline = minutes !== undefined && Number.isFinite(departure)
    ? arrivalLabel(departure + minutes * 60_000, criteria.departure) : undefined;
  return <section className="panel delivery" aria-labelledby="delivery-title">
    <div className="panel-header">
      <h2 id="delivery-title"><AlarmClock />配送时限</h2>
      {minutes !== undefined && <button className="quiet" onClick={() => onChange()}>清除</button>}
    </div>
    <label>出发时剩余
      <span><input type="number" aria-label="剩余配送时间" inputMode="numeric" min="0" max="720" step="1"
        value={minutes ?? ''} placeholder="选填" onChange={event => {
          const value = event.target.valueAsNumber;
          onChange(Number.isFinite(value) ? Math.min(720, Math.max(0, Math.round(value))) : undefined);
        }} />分钟</span>
    </label>
    {deadline && margin !== undefined && <div className="margin" aria-live="polite">
      <span>{selected ? '经停' : '直达'}{margin < 0 ? '超时' : '余量'}<b>{duration(margin)}</b></span>
      <span>最晚送达<time>{deadline}</time></span>
    </div>}
  </section>;
}

function StationCard({ stop, index, active, recommended, criteria, onPick }: {
  stop: Stop; index: number; active: boolean; recommended: boolean; criteria: Criteria; onPick: () => void;
}) {
  const { station } = stop;
  const note = stop.conditions.map(value => statusLabels[value]).join(' · ');
  const arrival = arrivalLabel(stop.arrival, criteria.departure);
  return <article className={`station ${active ? 'active' : ''}`}>
    <button className="station-select" type="button" aria-pressed={active} onClick={onPick}>
      <span className="station-heading">
        <span className="number">{index}</span>
        <strong>{station.name}</strong>
        {recommended && <span className="best">推荐</span>}
      </span>
      <span className="station-stats">
        <span>绕行 <b>{rideDifference(stop.extra)}</b></span><span>到站 <time>{arrival}</time></span>
      </span>
      <span className="tags">{station.facilities.map(f => {
        const Icon = facilityIcons[f];
        return <span key={f}><Icon />{facilities[f]}</span>;
      })}</span>
      {note && <span className="condition">{note}</span>}
    </button>
    {active && <div className="station-body">
      {station.address && <p><MapPin />{station.address}</p>}
      {!!station.hours.length && !station.estimated && <p><Clock3 />{station.hours.map(h => h.from + '–' + h.until).join(' / ')}</p>}
      {station.notes && <p>{station.notes}</p>}
      <div className="sources">
        {station.source && <a href={station.source.url} target="_blank" rel="noreferrer">来源 {station.source.date}<ExternalLink /></a>}
        {station.hoursSource && <a href={station.hoursSource.url} target="_blank" rel="noreferrer">时段公示<ExternalLink /></a>}
      </div>
    </div>}
  </article>;
}

const reasons = { location: '无法确认入口', route: '经停路线不完整', vehicle: '骑行方式不一致，无法比较' };
export function Results({ journey, stops, selected, criteria, onSelect, onBudget, expanded, onExpand }: {
  journey: Journey | null; stops: Stop[]; selected?: Stop; criteria: Criteria; onSelect: (id: string) => void;
  onBudget: (minutes: number) => void; expanded: boolean; onExpand: (open: boolean) => void;
}) {
  const eligible = stops.filter(s => s.status === 'eligible');
  const unknown = stops.filter(s => s.status === 'unknown');
  const rejected = stops.filter(s => s.status !== 'eligible' && s.status !== 'unknown');
  const hidden = rejected.length + (journey?.incomplete.length ?? 0);
  const suggested = nextBudget(stops, maxBudget);
  const card = (stop: Stop) => <StationCard key={stop.station.id} stop={stop} criteria={criteria}
    index={journey!.stops.findIndex(s => s.station.id === stop.station.id) + 1}
    active={stop === selected} recommended={stop === eligible[0]} onPick={() => onSelect(stop.station.id)} />;
  return <section className="panel results" aria-labelledby="stations-title">
    <div className="panel-header">
      <h2 id="stations-title"><Store />沿途驿站</h2>
      {journey && <span aria-live="polite"><b>{eligible.length}</b> 处符合条件</span>}
    </div>
    {!journey ? <p className="muted">规划路线后显示沿途补给点。</p> : <>
      {!eligible.length && <div className="no-match" role="status">
        {!criteria.departure ? '请填写出发时间。' : !stops.length ? '沿途暂无可比较的驿站。' :
          suggested ? <>当前绕行时间不足。<button type="button" onClick={() => onBudget(suggested)}>放宽至 {suggested} 分钟 <ArrowRight /></button></>
          : unknown.length ? '以下站点的开放时间需确认。'
          : stops.every(stop => stop.conditions.includes('late')) ? '经停预计超时，请检查配送时限或缩短停留。'
          : '暂无匹配驿站，可调整设施或出发时间。'}
      </div>}
      {eligible.map(card)}
      {!!unknown.length && <>
        <h3><Hourglass />待核实 <b>{unknown.length}</b></h3>
        {unknown.map(card)}
      </>}
      {hidden > 0 && <>
        <button className="excluded" type="button" aria-expanded={expanded} onClick={() => onExpand(!expanded)}>
          其他站点（{hidden}）<ChevronDown />
        </button>
        {expanded && <>
          {rejected.map(card)}
          {journey.incomplete.map(({ station, reason }) => <article key={station.id} className="unavailable">
            <strong>{station.name}</strong><p>{reasons[reason]}</p>
          </article>)}
        </>}
      </>}
      {eligible.length > 1 && <p className="sort-hint"><Route />按额外骑行时间从短到长排序</p>}
    </>}
  </section>;
}
