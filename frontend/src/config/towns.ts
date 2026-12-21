import townData from './towns.json';
/** Where people work. Coordinates are town centres: [longitude, latitude]. */
export interface Town {
  name: string;
  at: [number, number];
}

const GROUPS = townData.groups as [string, [string, number, number][]][];

export const TOWN_GROUPS = GROUPS.map(([label, towns]) => ({ label, towns: towns.map(([name, lng, lat]): Town => ({ name, at: [lng, lat] })) }));
export const TOWNS: Town[] = TOWN_GROUPS.flatMap((g) => g.towns);

const km = ([lng1, lat1]: [number, number], [lng2, lat2]: [number, number]) =>
  Math.hypot((lng1 - lng2) * 111.3 * Math.cos((lat1 * Math.PI) / 180), (lat1 - lat2) * 110.6);

export const nearestTown = (at: [number, number]) => TOWNS.map((t) => ({ name: t.name, km: km(at, t.at) })).sort((a, b) => a.km - b.km)[0];
