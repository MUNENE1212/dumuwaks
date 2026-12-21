/** Where people work. Coordinates are town centres: [longitude, latitude]. */
export interface Town {
  name: string;
  at: [number, number];
}

const GROUPS: [string, [string, number, number][]][] = [
  ['Around Ruiru and Thika Road', [
    ['Ruiru', 36.9606, -1.1489], ['Juja', 37.0144, -1.1018], ['Thika', 37.0693, -1.0333], ['Kahawa Sukari', 36.943, -1.1895],
    ['Kahawa West', 36.9, -1.183], ['Githurai', 36.914, -1.202], ['Kasarani', 36.897, -1.221], ['Roysambu', 36.887, -1.218],
    ['Zimmerman', 36.895, -1.21], ['Kiambu', 36.8356, -1.1714], ['Ruaka', 36.783, -1.206], ['Limuru', 36.6421, -1.1136], ['Kikuyu', 36.6629, -1.2463],
  ]],
  ['Nairobi', [
    ['Nairobi town', 36.8172, -1.2864], ['Westlands', 36.8108, -1.2676], ['Kilimani', 36.7869, -1.2893], ['Eastleigh', 36.849, -1.274],
    ['Umoja', 36.896, -1.279], ['Donholm', 36.888, -1.296], ['Kayole', 36.913, -1.275], ['Embakasi', 36.894, -1.323], ['Utawala', 36.962, -1.29],
    ['Ruai', 37.01, -1.27], ['South B', 36.833, -1.31], ['Lang’ata', 36.76, -1.34], ['Karen', 36.7073, -1.3197],
  ]],
  ['South of Nairobi', [
    ['Ongata Rongai', 36.74, -1.396], ['Ngong', 36.6699, -1.3527], ['Syokimau', 36.935, -1.362], ['Mlolongo', 36.939, -1.393],
    ['Kitengela', 36.96, -1.473], ['Athi River', 36.9783, -1.4563], ['Machakos', 37.2634, -1.5177], ['Kitui', 38.0106, -1.367],
  ]],
  ['Rest of Kenya', [
    ['Bungoma', 34.5606, 0.5635], ['Diani', 39.5947, -4.2797], ['Eldoret', 35.2698, 0.5143], ['Embu', 37.45, -0.531], ['Garissa', 39.6461, -0.4532],
    ['Kakamega', 34.7519, 0.2827], ['Kericho', 35.2831, -0.3677], ['Kilifi', 39.8499, -3.6305], ['Kisii', 34.768, -0.6817], ['Kisumu', 34.768, -0.0917],
    ['Kitale', 35.0062, 1.0157], ['Malindi', 40.1169, -3.2192], ['Meru', 37.649, 0.047], ['Mombasa', 39.6682, -4.0435], ['Murang’a', 37.1526, -0.721],
    ['Naivasha', 36.431, -0.7172], ['Nakuru', 36.08, -0.3031], ['Nanyuki', 37.0728, 0.0167], ['Nyeri', 36.9476, -0.4201], ['Voi', 38.5561, -3.396],
  ]],
];

export const TOWN_GROUPS = GROUPS.map(([label, towns]) => ({ label, towns: towns.map(([name, lng, lat]): Town => ({ name, at: [lng, lat] })) }));
export const TOWNS: Town[] = TOWN_GROUPS.flatMap((g) => g.towns);

const km = ([lng1, lat1]: [number, number], [lng2, lat2]: [number, number]) =>
  Math.hypot((lng1 - lng2) * 111.3 * Math.cos((lat1 * Math.PI) / 180), (lat1 - lat2) * 110.6);

export const nearestTown = (at: [number, number]) => TOWNS.map((t) => ({ name: t.name, km: km(at, t.at) })).sort((a, b) => a.km - b.km)[0];
