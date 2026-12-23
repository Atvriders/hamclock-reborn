// The world itself: coastlines, borders and city lights, served from our own files.
import { feature, mesh } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import type { FeatureCollection, Geometry, MultiLineString } from 'geojson';
import worldUrl from 'world-atlas/countries-50m.json?url';
import lightsUrl from './lights.json?url';

export interface Light { lat: number; lon: number; glow: number }
export interface Atlas { land: FeatureCollection<Geometry>; coast: MultiLineString; borders: MultiLineString; lights: Light[] }

let loading: Promise<Atlas> | null = null;

export function loadAtlas(): Promise<Atlas> {
  loading ??= (async () => {
    const [w, l] = await Promise.all([worldUrl, lightsUrl].map(async (u) => {
      const res = await fetch(u);
      if (!res.ok) throw new Error(`map data: ${res.status}`);
      return res.json();
    }));
    const topo = w as Topology<{ countries: GeometryCollection; land: GeometryCollection }>;
    const raw = atob(l.data), view = new DataView(Uint8Array.from(raw, (c) => c.charCodeAt(0)).buffer);
    const lights: Light[] = [];
    for (let i = 0; i + 5 <= view.byteLength; i += 5) {
      lights.push({ lon: view.getInt16(i, true) / 100, lat: view.getInt16(i + 2, true) / 100, glow: view.getUint8(i + 4) / 255 });
    }
    return {
      land: feature(topo, topo.objects.land) as FeatureCollection<Geometry>,
      coast: mesh(topo, topo.objects.countries as never, (a: unknown, b: unknown) => a === b),
      borders: mesh(topo, topo.objects.countries as never, (a: unknown, b: unknown) => a !== b),
      lights,
    };
  })();
  loading.catch(() => { loading = null; });
  return loading;
}
