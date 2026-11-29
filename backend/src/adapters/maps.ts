import { z } from 'zod';
import { AppError } from '../errors';
import { fetchJson } from './http';

export interface LatLng { readonly lat: number; readonly lng: number }

export interface PlaceCandidate {
  /** OpenStreetMap element id, e.g. "node/123456". */
  readonly placeId: string;
  readonly name: string;
  readonly address: string;
  readonly phoneE164: string | null;
  readonly city: string | null;
  readonly stateName: string | null;
  readonly location: LatLng | null;
  readonly mapsUri: string | null;
  /** What the shop is tagged as on the map, e.g. "hardware". */
  readonly kind: string;
  readonly distanceKm: number | null;
  /** Where the candidate came from; mapsUri is the map entry or, for web results, the source page. */
  readonly source?: 'openStreetMap' | 'directory' | 'webSearch';
  /** Merchant directory: how the merchant prefers to be contacted. */
  readonly channel?: 'whatsapp' | 'call' | null;
}

/** Map port: dealer discovery, place lookup and road distance. */
export interface Maps {
  searchDealers(near: LatLng, radiusMeters: number): Promise<PlaceCandidate[]>;
  /** "Vasai, Maharashtra" -> coordinates; null when nothing matches. */
  geocode(query: string): Promise<(LatLng & { label: string }) | null>;
  /** State name at a point (from the map's administrative boundaries); null when unknown. */
  stateAt(point: LatLng): Promise<string | null>;
  roadDistanceMeters(from: LatLng, to: LatLng): Promise<number>;
}

/** Largest search radius; larger areas make public Overpass servers time out. */
export const MAX_SEARCH_RADIUS_M = 50_000;
/** Results kept per search, nearest first. */
export const MAX_RESULTS = 40;
/** Overpass must answer within the API's 29 s; servers are queried in parallel and the first good answer wins. */
const OVERPASS_TIMEOUT_MS = 22_000;
/** Nominatim usage policy: at most 1 request per second, identifying User-Agent. https://operations.osmfoundation.org/policies/nominatim/ */
const NOMINATIM_GAP_MS = 1100;

/**
 * Public Overpass API instances (free, no key). The main one is often at capacity, so mirrors run in
 * parallel. https://wiki.openstreetmap.org/wiki/Overpass_API#Public_Overpass_API_instances
 */
export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
] as const;

/** Map tags that mark shops likely to sell building hardware, fittings, tools and steel. */
const SHOP_TAGS = 'hardware|doityourself|trade|building_materials|tools|houseware|locksmith';
const CRAFT_TAGS = 'metal_construction|welder|blacksmith|carpenter';

const OverpassResponse = z.object({
  elements: z.array(z.object({
    type: z.enum(['node', 'way', 'relation']),
    id: z.number(),
    lat: z.number().optional(),
    lon: z.number().optional(),
    center: z.object({ lat: z.number(), lon: z.number() }).optional(),
    tags: z.record(z.string(), z.string()).optional(),
  })),
});
const NominatimSearch = z.array(z.object({ lat: z.string(), lon: z.string(), display_name: z.string() }));
const NominatimReverse = z.object({ address: z.object({ state: z.string().optional() }).optional() });
const OsrmRoute = z.object({ code: z.string(), routes: z.array(z.object({ distance: z.number() })).optional() });

/**
 * OpenStreetMap stack, free and without API keys:
 *   Overpass (shops near a point), Nominatim (place names <-> coordinates), OSRM (road distance).
 * Coverage of Indian shops and phone numbers is partial; buyers add missing numbers themselves.
 */
export class OpenStreetMap implements Maps {
  private nominatimQueue: Promise<unknown> = Promise.resolve();
  private lastNominatim = 0;
  private readonly geocodeCache = new Map<string, (LatLng & { label: string }) | null>();

  constructor(private readonly userAgent: string, private readonly fetchImpl: typeof fetch = fetch, private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))) {}

  async searchDealers(near: LatLng, radiusMeters: number): Promise<PlaceCandidate[]> {
    const r = Math.round(Math.min(radiusMeters, MAX_SEARCH_RADIUS_M));
    const at = `around:${r},${near.lat},${near.lng}`;
    const query = `[out:json][timeout:20];(nwr["shop"~"^(${SHOP_TAGS})$"](${at});nwr["craft"~"^(${CRAFT_TAGS})$"](${at}););out center tags ${MAX_RESULTS * 2};`;
    const res = await this.overpass(query);
    return res.elements
      .map((e): PlaceCandidate | null => {
        const t = e.tags ?? {};
        if (!t.name) return null;
        const lat = e.lat ?? e.center?.lat;
        const lng = e.lon ?? e.center?.lon;
        const location = lat !== undefined && lng !== undefined ? { lat, lng } : null;
        const phoneRaw = (t.phone ?? t['contact:phone'] ?? t['contact:mobile'] ?? t.mobile ?? '').split(/[;,/]/)[0];
        const street = [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ');
        const address = t['addr:full'] ?? [street, t['addr:suburb'], t['addr:city'] ?? t['addr:town'], t['addr:postcode']].filter(Boolean).join(', ');
        return {
          placeId: `${e.type}/${e.id}`,
          name: t.name,
          address,
          phoneE164: phoneRaw ? toE164(phoneRaw) : null,
          city: t['addr:city'] ?? t['addr:town'] ?? t['addr:village'] ?? t['addr:suburb'] ?? null,
          stateName: t['addr:state'] ?? null,
          location,
          mapsUri: `https://www.openstreetmap.org/${e.type}/${e.id}`,
          kind: t.shop ?? t.craft ?? 'shop',
          distanceKm: location ? Math.round(haversineKm(near, location) * 10) / 10 : null,
        };
      })
      .filter((p): p is PlaceCandidate => p !== null)
      .sort((a, b) => Number(!!b.phoneE164) - Number(!!a.phoneE164) || (a.distanceKm ?? 1e9) - (b.distanceKm ?? 1e9))
      .slice(0, MAX_RESULTS);
  }

  async geocode(query: string): Promise<(LatLng & { label: string }) | null> {
    const key = query.trim().toLowerCase();
    if (this.geocodeCache.has(key)) return this.geocodeCache.get(key)!;
    const r = await this.nominatim(`search?format=jsonv2&limit=1&countrycodes=in&q=${encodeURIComponent(query)}`, NominatimSearch);
    const hit = r[0] ? { lat: Number(r[0].lat), lng: Number(r[0].lon), label: r[0].display_name } : null;
    this.geocodeCache.set(key, hit);
    return hit;
  }

  async stateAt(point: LatLng): Promise<string | null> {
    const r = await this.nominatim(`reverse?format=jsonv2&zoom=5&lat=${point.lat}&lon=${point.lng}`, NominatimReverse);
    return r.address?.state ?? null;
  }

  async roadDistanceMeters(from: LatLng, to: LatLng): Promise<number> {
    // OSRM public demo server, fair use. https://github.com/Project-OSRM/osrm-backend/wiki/Demo-server
    const r = await fetchJson('Road distance (OSRM)', `https://router.project-osrm.org/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=false`,
      { headers: { 'user-agent': this.userAgent } }, OsrmRoute, this.fetchImpl);
    const d = r.routes?.[0]?.distance;
    if (r.code !== 'Ok' || d === undefined) throw new AppError('EXTERNAL_API', 'No road route found between the dealer and your shop', 'Ask the dealer for transport charges');
    return d;
  }

  /** Runs the query on every public server at once; the first valid answer wins, the rest are cancelled. */
  private async overpass(query: string): Promise<z.infer<typeof OverpassResponse>> {
    const controllers = OVERPASS_ENDPOINTS.map(() => new AbortController());
    const timer = setTimeout(() => controllers.forEach((c) => c.abort()), OVERPASS_TIMEOUT_MS);
    const attempts = OVERPASS_ENDPOINTS.map(async (url, i) => {
      const res = await this.fetchImpl(url, {
        method: 'POST', signal: controllers[i].signal,
        headers: { 'user-agent': this.userAgent, 'content-type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
      });
      if (!res.ok) throw new Error(`${new URL(url).host} HTTP ${res.status}`);
      const parsed = OverpassResponse.safeParse(await res.json());
      if (!parsed.success) throw new Error(`${new URL(url).host} unexpected response`);
      return parsed.data;
    });
    try {
      const data = await Promise.any(attempts);
      controllers.forEach((c) => c.abort());
      return data;
    } catch (e) {
      const reasons = e instanceof AggregateError ? e.errors.map((x: Error) => x.message).join('; ') : (e as Error).message;
      throw new AppError('EXTERNAL_API', 'The free map search servers are busy', 'Try again in a minute, or add dealers you know yourself', { reasons });
    } finally {
      clearTimeout(timer);
    }
  }

  /** Nominatim calls are serialised to respect the 1 request/second policy. */
  private nominatim<T>(path: string, schema: z.ZodType<T>): Promise<T> {
    const run = this.nominatimQueue.catch(() => undefined).then(async () => {
      const wait = this.lastNominatim + NOMINATIM_GAP_MS - Date.now();
      if (wait > 0) await this.sleep(wait);
      try {
        return await fetchJson('Place lookup (Nominatim)', `https://nominatim.openstreetmap.org/${path}`, { headers: { 'user-agent': this.userAgent, 'accept-language': 'en' } }, schema, this.fetchImpl);
      } finally {
        this.lastNominatim = Date.now();
      }
    });
    this.nominatimQueue = run;
    return run;
  }
}

/** Great-circle distance in km (display and sorting only). */
export function haversineKm(a: LatLng, b: LatLng): number {
  const rad = (d: number): number => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** "+91 98220 12345" -> "+919822012345"; returns null for anything that is not a plausible E.164 number. */
export function toE164(raw: string): string | null {
  const digits = raw.replace(/[^\d+]/g, '');
  if (/^\+[1-9]\d{7,14}$/.test(digits)) return digits;
  if (/^0?[6-9]\d{9}$/.test(digits)) return `+91${digits.slice(-10)}`;
  return null;
}

/** GST state codes by state name, as published by GSTN. Unlisted names return null (asked, not guessed). */
export const GST_STATE_CODES: Readonly<Record<string, string>> = {
  'jammu and kashmir': '01',
  'himachal pradesh': '02',
  'punjab': '03',
  'chandigarh': '04',
  'uttarakhand': '05',
  'haryana': '06',
  'delhi': '07',
  'rajasthan': '08',
  'uttar pradesh': '09',
  'bihar': '10',
  'sikkim': '11',
  'arunachal pradesh': '12',
  'nagaland': '13',
  'manipur': '14',
  'mizoram': '15',
  'tripura': '16',
  'meghalaya': '17',
  'assam': '18',
  'west bengal': '19',
  'jharkhand': '20',
  'odisha': '21',
  'chhattisgarh': '22',
  'madhya pradesh': '23',
  'gujarat': '24',
  'dadra and nagar haveli and daman and diu': '26',
  'maharashtra': '27',
  'karnataka': '29',
  'goa': '30',
  'lakshadweep': '31',
  'kerala': '32',
  'tamil nadu': '33',
  'puducherry': '34',
  'andaman and nicobar islands': '35',
  'telangana': '36',
  'andhra pradesh': '37',
  'ladakh': '38',
};

export function stateCodeFor(stateName: string | null): string | null {
  return stateName ? GST_STATE_CODES[stateName.trim().toLowerCase()] ?? null : null;
}
