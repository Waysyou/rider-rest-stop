import { z } from 'zod';
import { coordinateText } from './amap.ts';

// Fetch only the visible background. Leaflet draws selectable routes and markers.
export const requestSchema = z.strictObject({
  width: z.number().int().min(200).max(1024),
  height: z.number().int().min(200).max(1024),
  center: z.tuple([z.number().min(73).max(136), z.number().min(18).max(54)]),
  zoom: z.number().int().min(4).max(17),
});

export function staticMapUrl(input: z.infer<typeof requestSchema>, key: string) {
  const url = new URL('https://restapi.amap.com/v3/staticmap');
  url.search = new URLSearchParams({
    key, location: coordinateText(input.center), zoom: String(input.zoom),
    size: `${input.width}*${input.height}`, scale: '1',
  }).toString();
  return url;
}
