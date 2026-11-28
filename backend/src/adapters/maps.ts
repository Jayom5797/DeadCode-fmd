import { z } from 'zod';
import { fetchJson } from './http';
import { SecretSource } from './secrets';

export interface PlaceCandidate {
  readonly placeId: string;
  readonly name: string;
  readonly address: string;
  readonly phoneE164: string | null;
  readonly city: string | null;
  readonly stateName: string | null;
  readonly location: { lat: number; lng: number } | null;
  readonly mapsUri: string | null;
}

export interface Maps {
  searchDealers(query: string, near: { lat: number; lng: number }, radiusMeters: number): Promise<PlaceCandidate[]>;
  roadDistanceMeters(from: { lat: number; lng: number }, to: { lat: number; lng: number }): Promise<number>;
}

const PlacesResponse = z.object({
  places: z.array(z.object({
    id: z.string(),
    displayName: z.object({ text: z.string() }).optional(),
    formattedAddress: z.string().optional(),
    internationalPhoneNumber: z.string().optional(),
    location: z.object({ latitude: z.number(), longitude: z.number() }).optional(),
    addressComponents: z.array(z.object({ longText: z.string(), types: z.array(z.string()) })).optional(),
    googleMapsUri: z.string().optional(),
  })).optional(),
});

const RoutesResponse = z.object({ routes: z.array(z.object({ distanceMeters: z.number() })).optional() });

/** Places API (New) Text Search, max 50 km bias radius. https://developers.google.com/maps/documentation/places/web-service/text-search */
export const MAX_PLACES_RADIUS_M = 50_000;

/** Google Maps Platform: Places Text Search (New) and Routes computeRoutes. */
export class GoogleMaps implements Maps {
  constructor(private readonly apiKey: SecretSource, private readonly fetchImpl: typeof fetch = fetch) {}

  async searchDealers(query: string, near: { lat: number; lng: number }, radiusMeters: number): Promise<PlaceCandidate[]> {
    const key = await this.apiKey();
    const r = await fetchJson('Google Places', 'https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Goog-Api-Key': key,
        'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.internationalPhoneNumber,places.location,places.addressComponents,places.googleMapsUri',
      },
      body: JSON.stringify({
        textQuery: query,
        regionCode: 'IN',
        pageSize: 20,
        locationBias: { circle: { center: { latitude: near.lat, longitude: near.lng }, radius: Math.min(radiusMeters, MAX_PLACES_RADIUS_M) } },
      }),
    }, PlacesResponse, this.fetchImpl);
    return (r.places ?? []).map((p) => {
      const comp = (type: string): string | null => p.addressComponents?.find((c) => c.types.includes(type))?.longText ?? null;
      return {
        placeId: p.id,
        name: p.displayName?.text ?? 'Unnamed place',
        address: p.formattedAddress ?? '',
        phoneE164: p.internationalPhoneNumber ? toE164(p.internationalPhoneNumber) : null,
        city: comp('locality') ?? comp('administrative_area_level_3'),
        stateName: comp('administrative_area_level_1'),
        location: p.location ? { lat: p.location.latitude, lng: p.location.longitude } : null,
        mapsUri: p.googleMapsUri ?? null,
      };
    });
  }

  async roadDistanceMeters(from: { lat: number; lng: number }, to: { lat: number; lng: number }): Promise<number> {
    const key = await this.apiKey();
    const r = await fetchJson('Google Routes', 'https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'routes.distanceMeters' },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude: from.lat, longitude: from.lng } } },
        destination: { location: { latLng: { latitude: to.lat, longitude: to.lng } } },
        travelMode: 'DRIVE',
      }),
    }, RoutesResponse, this.fetchImpl);
    const d = r.routes?.[0]?.distanceMeters;
    if (d === undefined) throw new Error('No road route found');
    return d;
  }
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
