import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import {
  ArrowDownUp, ArrowRight, Bike, Check, Flag, Github, Layers, MapPin, Moon, Navigation, RotateCcw,
  Route, SlidersHorizontal, Store, Sun, Zap,
} from 'lucide-react';
import { evaluate, facilities, localDeparture } from '../shared/model.ts';
import type { Criteria, Facility, Journey, Place } from '../shared/model.ts';
import { liveExample, reverseSample, sampleCriteria, sampleJourney } from '../shared/sample.ts';
import { RouteMap } from './map.tsx';
import { OrderImport } from './order-import.tsx';
import { PlaceField, post } from './place.tsx';
import { Comparison, DeliveryWindow, facilityIcons, maxBudget, Results } from './results.tsx';
import { useRiderTheme } from './theme.ts';
import mark from './mark.svg';
import './style.css';

type Config = { live: boolean; staticMap: boolean; vehicle: 'bicycle' | 'ebike' };
const repo = 'https://github.com/Waysyou/rider-rest-stop';
const mobileSections = [
  { id: 'settings', label: '行程', icon: SlidersHorizontal },
  { id: 'map', label: '路线', icon: Layers },
  { id: 'stations', label: '驿站', icon: Store },
];
const empty = { origin: '', destination: '' };

function defaults(demo: boolean): Criteria {
  const now = localDeparture();
  return { ...sampleCriteria, departure: demo ? now.slice(0, 11) + '14:30' : now, remainingMinutes: demo ? 25 : undefined };
}

function focusSection(id: string) {
  const section = document.getElementById(id);
  section?.focus({ preventScroll: true });
  section?.scrollIntoView({ block: 'start' });
}

function App() {
  const { theme, toggleTheme } = useRiderTheme();
  const [config, setConfig] = useState<Config>();
  const [demo, setDemo] = useState(true);
  const [reversed, setReversed] = useState(false);
  const [criteria, setCriteria] = useState(() => defaults(true));
  const [liveJourney, setLiveJourney] = useState<Journey | null>(null);
  const [origin, setOrigin] = useState<Place | null>(null);
  const [destination, setDestination] = useState<Place | null>(null);
  const [texts, setTexts] = useState(empty);
  const [revision, setRevision] = useState(0);
  const [selectedId, setSelectedId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [section, setSection] = useState('settings');
  const run = useRef<AbortController | undefined>(undefined);
  const journey = demo ? (reversed ? reverseSample : sampleJourney) : liveJourney;
  const stops = useMemo(() => journey ? evaluate(journey, criteria) : [], [journey, criteria]);
  const selected = stops.find(s => s.station.id === selectedId)
    ?? stops.find(s => s.status === 'eligible') ?? stops.find(s => s.status === 'unknown');
  const vehicle = (journey?.direct.vehicle ?? config?.vehicle) === 'bicycle' ? '自行车' : '电动车';

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/config', { signal: controller.signal })
      .then(res => res.json()).then(setConfig)
      .catch(() => { if (!controller.signal.aborted) setMessage('未连接到本地服务，请检查启动命令。'); });
    return () => { controller.abort(); run.current?.abort(); };
  }, []);

  useEffect(() => {
    if (!demo && liveJourney && window.matchMedia('(max-width: 760px)').matches) focusSection('map');
  }, [demo, liveJourney]);

  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 760px)');
    function trackSection() {
      if (!narrow.matches) return;
      const current = mobileSections.findLast(({ id }) => {
        const panel = document.getElementById(id);
        return panel && panel.getBoundingClientRect().top < window.innerHeight * 0.38;
      });
      const bottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1;
      setSection(bottom ? 'stations' : current?.id ?? 'settings');
    }
    trackSection();
    window.addEventListener('scroll', trackSection, { passive: true });
    window.addEventListener('resize', trackSection);
    return () => {
      window.removeEventListener('scroll', trackSection);
      window.removeEventListener('resize', trackSection);
    };
  }, [journey]);

  function clearSelection() {
    setSelectedId(undefined);
    setExpanded(false);
  }
  function clearRoute() {
    run.current?.abort();
    clearSelection();
    setLiveJourney(null);
    setMessage('');
    setBusy(false);
  }
  function fillPlaces(places: typeof empty) {
    clearRoute();
    setOrigin(null);
    setDestination(null);
    setTexts(places);
    setRevision(x => x + 1);
  }
  function switchMode(sample: boolean) {
    if (sample === demo) return;
    run.current?.abort();
    clearSelection();
    setBusy(false);
    setMessage('');
    setDemo(sample);
    setCriteria(defaults(sample));
  }
  function changeCriteria<K extends keyof Criteria>(key: K, value: Criteria[K]) {
    setCriteria(prev => ({ ...prev, [key]: value }));
    clearSelection();
  }
  function swap() {
    clearRoute();
    if (demo) setReversed(!reversed);
    else {
      setOrigin(destination);
      setDestination(origin);
      setTexts({ origin: texts.destination, destination: texts.origin });
      setRevision(x => x + 1);
    }
  }
  async function calculate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (demo || !config?.live || busy) return;
    if (!origin || !destination) { setMessage('请搜索并选中起点和终点。'); return; }
    clearRoute();
    const controller = new AbortController();
    run.current = controller;
    setBusy(true);
    try {
      const result = await post<Journey>('/api/journey', { origin, destination }, controller.signal);
      setLiveJourney(result);
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : '路线查询失败。');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const selectStation = useCallback((id: string) => {
    setSelectedId(id);
    if (stops.some(s => s.station.id === id && s.status !== 'eligible' && s.status !== 'unknown')) {
      setExpanded(true);
    }
  }, [stops]);

  return <>
    <header className="masthead">
      <div className="header-inner">
        <div className="brand">
          <img width="34" height="34" src={mark} alt="" />
          <h1>顺路歇一站</h1><span>骑手驿站规划</span>
        </div>
        <div className="header-actions">
          <div className="modes" role="group" aria-label="规划模式">
            <button aria-pressed={demo} onClick={() => switchMode(true)}>示例路线</button>
            <button aria-pressed={!demo} onClick={() => switchMode(false)}>实时规划</button>
          </div>
          <button className="icon-button" onClick={toggleTheme} aria-label={theme === 'light' ? '切换到夜间模式' : '切换到日间模式'}>
            {theme === 'light' ? <Moon /> : <Sun />}
          </button>
          <a className="icon-button github" href={repo} target="_blank" rel="noreferrer" aria-label="GitHub 项目"><Github /></a>
        </div>
      </div>
    </header>
    <main className={journey ? 'workspace planned' : 'workspace'}>
      <section id="settings" className="panel controls" aria-labelledby="settings-title" tabIndex={-1}>
        <div className="panel-header">
          <h2 id="settings-title"><SlidersHorizontal />行程设置</h2>
          <button className="quiet" onClick={() => {
            setCriteria(defaults(demo));
            setReversed(false);
            fillPlaces(empty);
          }}><RotateCcw />重置</button>
        </div>
        <form onSubmit={calculate}>
          {!demo && <div className="live-intro">
            {config?.live ? <button type="button" className="quiet" onClick={() => fillPlaces(liveExample)}>填入示例地址 <ArrowRight /></button>
              : config ? <p>实时搜索和算路需要高德服务。<a href={repo + '#live'} target="_blank" rel="noreferrer">查看配置</a></p>
                : <p>{message || '正在检查实时服务…'}</p>}
          </div>}
          <div className="place-box">
            {demo && journey ? <>
              <div className="sample-place"><Navigation /><span>起点</span><strong>{journey.origin.name}</strong></div>
              <div className="sample-place"><Flag /><span>终点</span><strong>{journey.destination.name}</strong></div>
            </> : <>
              <PlaceField key={'from' + revision} label="起点" text={texts.origin} place={origin} enabled={!!config?.live}
                onChange={value => { setTexts({ ...texts, origin: value }); setOrigin(null); clearRoute(); }}
                onSelect={place => { setTexts({ ...texts, origin: place.name }); setOrigin(place); clearRoute(); }} />
              <PlaceField key={'to' + revision} label="终点" text={texts.destination} place={destination} enabled={!!config?.live}
                onChange={value => { setTexts({ ...texts, destination: value }); setDestination(null); clearRoute(); }}
                onSelect={place => { setTexts({ ...texts, destination: place.name }); setDestination(place); clearRoute(); }} />
            </>}
            <button className="swap" aria-label="交换起点终点" type="button" onClick={swap}><ArrowDownUp /></button>
          </div>
          <div className="time-fields">
            <label>出发时间 <small>北京时间</small>
              <input type="datetime-local" aria-label="出发时间" min="2020-01-01T00:00" max="2099-12-31T23:59" required value={criteria.departure}
                onChange={event => changeCriteria('departure', event.target.value)} />
            </label>
            <label>停留时长
              <select aria-label="停留时间" value={criteria.stopMinutes} onChange={event => changeCriteria('stopMinutes', Number(event.target.value))}>
                {[0, 3, 5, 10, 15].map(minutes => <option key={minutes} value={minutes}>{minutes} 分钟</option>)}
              </select>
            </label>
          </div>
          <fieldset>
            <legend>需要的设施</legend>
            <div className="facilities">
              {Object.entries(facilities).map(([key, label]) => {
                const value = key as Facility;
                const Icon = facilityIcons[value];
                const pressed = criteria.needs.includes(value);
                return <button key={value} type="button" aria-pressed={pressed} onClick={() => changeCriteria('needs',
                  pressed ? criteria.needs.filter(item => item !== value) : [...criteria.needs, value])}>
                  <Icon />{label}{pressed && <Check className="check" />}
                </button>;
              })}
            </div>
          </fieldset>
          <div className="range-field">
            <label htmlFor="budget">绕行上限 <output htmlFor="budget"><b>{criteria.budget}</b> 分钟</output></label>
            <input id="budget" aria-label="绕行上限" aria-valuetext={criteria.budget + ' 分钟'} type="range" min="0" max={maxBudget} step="1" value={criteria.budget}
              style={{ '--fill': criteria.budget / maxBudget * 100 + '%' } as CSSProperties}
              onChange={event => changeCriteria('budget', Number(event.target.value))} />
            <div className="presets" role="group" aria-label="绕行时间快捷设置">
              {[3, 5, 8, 10, 15].map(minutes => <button key={minutes} type="button" aria-pressed={criteria.budget === minutes}
                onClick={() => changeCriteria('budget', minutes)}>{minutes} 分</button>)}
            </div>
            <small>只计算多骑的时间，停留另计。</small>
          </div>
          {!demo && config?.live && <button type="submit" className="primary" disabled={busy}>
            {busy ? '正在规划…' : '查找沿途驿站'} <ArrowRight /></button>}
          {!demo && config && message && <p className="form-message" role="alert">{message}</p>}
          <OrderImport onApply={places => {
            switchMode(false);
            fillPlaces(places);
            focusSection('settings');
          }} />
        </form>
      </section>
      <div className="route-column" id="map" tabIndex={-1}>
        <section className="panel overview" aria-labelledby="map-title">
          <div className="panel-header">
            <h2 id="map-title"><Route />路线概览</h2>
            {journey && <span className="vehicle">{vehicle === '电动车' ? <Zap /> : <Bike />}
              {demo ? '模拟' : '高德'}{vehicle}{journey.direct.vehicle === 'bicycle' && config?.vehicle === 'ebike' ? '（备用）' : ''}
            </span>}
          </div>
          {journey ? <>
            <RouteMap journey={journey} stops={stops} staticMap={!!config?.staticMap && !demo} selected={selected} onSelect={selectStation} />
            <div className="legend">
              <span className={selected ? 'dashed' : 'solid'}>直达</span>
              {selected && <span className="solid">经停 {selected.station.name}</span>}
            </div>
          </> : <div className="blank-map" role="status"><MapPin />
            {busy ? '正在比较直达与经停路线…' : config?.live ? '选择起点、终点后查找沿途驿站' : '当前未连接高德服务'}
            {!busy && <button className="quiet" onClick={() => switchMode(true)}>打开示例路线 <ArrowRight /></button>}
          </div>}
        </section>
        {journey && <Comparison journey={journey} criteria={criteria} selected={selected} />}
      </div>
      <div className="station-column" id="stations" tabIndex={-1}>
        <Results journey={journey} stops={stops} criteria={criteria} selected={selected} onSelect={selectStation}
          onBudget={minutes => changeCriteria('budget', minutes)} expanded={expanded} onExpand={open => {
            setExpanded(open);
            if (!open && selected && !['eligible', 'unknown'].includes(selected.status)) setSelectedId(undefined);
          }} />
        {journey && <DeliveryWindow journey={journey} criteria={criteria} selected={selected}
          onChange={minutes => changeCriteria('remainingMinutes', minutes)} />}
      </div>
    </main>
    {journey && <nav aria-label="行程快捷导航" className="mobile-nav">
      {mobileSections.map(({ id, label, icon: Icon }) => <button key={id} aria-controls={id} aria-current={section === id ? 'location' : undefined}
        onClick={() => focusSection(id)}><Icon />{label}</button>)}
    </nav>}
  </>;
}
export default App;
