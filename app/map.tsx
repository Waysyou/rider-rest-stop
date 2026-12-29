import { useEffect, useRef, useState } from 'react';
import { Crosshair, Minus, Plus } from 'lucide-react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { evaluate, Journey, Point } from '../shared/model.ts';
import { statusLabels } from '../shared/model.ts';
import { drawDistrict } from './city.ts';

type Stop = ReturnType<typeof evaluate>[number];
const latLng = ([lng, lat]: Point): L.LatLngTuple => [lat, lng];

function icon(text: string, kind: string, label?: string) {
  const badge = document.createElement('span');
  badge.className = 'pin ' + kind;
  badge.textContent = text;
  if (label) {
    const name = document.createElement('span');
    name.className = 'pin-name';
    name.textContent = label;
    badge.append(name);
  }
  return L.divIcon({ html: badge, className: 'marker', iconSize: [28, 28] });
}

// A single viewport image, requested after panning settles. Never expose a provider key to the browser.
function addBackground(map: L.Map, report: (text: string) => void) {
  let timer = 0;
  let request: AbortController | undefined;
  let overlay: L.ImageOverlay | undefined;
  let imageUrl = '';
  const refresh = () => {
    request?.abort();
    window.clearTimeout(timer);
    timer = window.setTimeout(async () => {
      const { signal } = request = new AbortController();
      const { lat, lng } = map.getCenter();
      const size = map.getSize();
      const width = Math.min(1024, Math.max(200, size.x));
      const height = Math.min(1024, Math.max(200, size.y));
      const zoom = map.getZoom();
      const start = map.latLngToContainerPoint([lat, lng]).subtract([width / 2, height / 2]);
      const bounds = L.latLngBounds(map.containerPointToLatLng(start), map.containerPointToLatLng(start.add([width, height])));
      try {
        const res = await fetch('/api/map', {
          method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ center: [lng, lat], zoom, width, height }),
        });
        if (!res.ok || !res.headers.get('content-type')?.startsWith('image/')) throw new Error();
        const blob = await res.blob();
        if (signal.aborted) return;
        overlay?.remove();
        URL.revokeObjectURL(imageUrl);
        imageUrl = URL.createObjectURL(blob);
        overlay = L.imageOverlay(imageUrl, bounds, { pane: 'tilePane' }).addTo(map);
        report('© 高德地图');
      } catch {
        if (!signal.aborted) {
          overlay?.remove();
          report('底图不可用 · 仅显示路线');
        }
      }
    }, 300);
  };
  map.on('moveend resize', refresh);
  refresh();
  return () => {
    window.clearTimeout(timer);
    request?.abort();
    map.off('moveend resize', refresh);
    URL.revokeObjectURL(imageUrl);
  };
}

export function RouteMap({ journey, stops, selected, staticMap, onSelect }: {
  journey: Journey; stops: Stop[]; selected?: Stop; staticMap: boolean; onSelect: (id: string) => void;
}) {
  const node = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const reset = useRef<() => void>(() => {});
  const [credit, setCredit] = useState('路线示意');
  const sample = journey.mode === 'sample';

  useEffect(() => {
    const el = node.current!;
    const map = L.map(el, {
      minZoom: 4, maxZoom: 17, zoomSnap: sample ? 0.1 : 1, zoomControl: false,
      attributionControl: false, scrollWheelZoom: false, zoomAnimation: false,
    });
    mapRef.current = map;
    if (sample) drawDistrict(map);
    const bounds = L.latLngBounds([
      latLng(journey.origin.position), latLng(journey.destination.position), ...journey.direct.path.map(latLng),
      ...journey.stops.flatMap(stop => [stop.position, ...stop.approach.path, ...stop.onward.path].map(latLng)),
    ]);
    const fit = () => {
      const small = el.clientWidth < 480;
      map.fitBounds(bounds, {
        paddingTopLeft: [small ? 32 : 64, 62], paddingBottomRight: [small ? 32 : 64, 60],
        maxZoom: 16, animate: false,
      });
    };
    reset.current = fit;
    fit();
    if (sample) map.setMinZoom(Math.max(4, Math.floor(map.getZoom()) - 1));
    setCredit('路线示意');
    const dispose = !sample && staticMap ? addBackground(map, setCredit) : undefined;
    const observer = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
      fit();
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      dispose?.();
      map.remove();
      mapRef.current = null;
    };
  }, [journey, sample, staticMap]);

  useEffect(() => {
    const map = mapRef.current!;
    const layer = L.layerGroup().addTo(map);
    const draw = (paths: Point[][], kind: string, weight: number, dashed = false) => {
      const lines = paths.filter(path => path.length > 1).map(path => path.map(latLng));
      if (!lines.length) return;
      const common = { interactive: false, lineCap: 'round' as const, lineJoin: 'round' as const };
      L.polyline(lines, { ...common, className: 'path-case', weight: weight + 3 }).addTo(layer);
      L.polyline(lines, { ...common, className: kind, weight, dashArray: dashed ? '6 8' : undefined }).addTo(layer);
    };
    draw([journey.direct.path], selected ? 'path-direct' : 'path-via', selected ? 3 : 5, !!selected);
    if (selected) draw([selected.approach.path, selected.onward.path], 'path-via', 5);
    for (const [label, place] of [['起', journey.origin], ['终', journey.destination]] as const) {
      L.marker(latLng(place.position), {
        icon: icon(label, 'endpoint', sample ? place.name : undefined), title: place.name,
        interactive: false, keyboard: false, zIndexOffset: 500,
      }).addTo(layer);
    }
    for (const [index, stop] of journey.stops.entries()) {
      const { station, position } = stop;
      const active = selected?.station.id === station.id;
      const state = stops.find(s => s.station.id === station.id)?.status;
      const name = station.name + (state ? ' · ' + statusLabels[state] : '');
      const marker = L.marker(latLng(position), {
        icon: icon(String(index + 1), active ? 'chosen' : 'candidate', active ? station.name : undefined),
        title: name, zIndexOffset: active ? 1000 : 0,
      }).addTo(layer);
      marker.getElement()?.setAttribute('aria-label', name);
      marker.on('click', () => onSelect(station.id));
      marker.on('keydown', event => {
        if (event.originalEvent.key === 'Enter' || event.originalEvent.key === ' ') {
          event.originalEvent.preventDefault();
          onSelect(station.id);
        }
      });
    }
    if (selected) map.panInside(latLng(selected.position), { padding: [40, 60], animate: false });
    return () => { layer.remove(); };
  }, [journey, staticMap, stops, selected, onSelect]);

  return <div className={`map-surface ${sample ? 'demo-map' : 'live-map'}`}>
    <div ref={node} className="route-map" aria-label={sample ? '示例路线示意图' : '骑行路线地图'} />
    <div className="map-tools">
      <button type="button" aria-label="放大地图" onClick={() => mapRef.current?.zoomIn()}><Plus /></button>
      <button type="button" aria-label="缩小地图" onClick={() => mapRef.current?.zoomOut()}><Minus /></button>
      <button type="button" aria-label="路线全览" onClick={() => reset.current()}><Crosshair /></button>
    </div>
    <div className="map-caption">{sample ? '虚构街区 · 仅供演示' : credit}</div>
  </div>;
}
