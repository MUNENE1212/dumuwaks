/**
 * The categories DumuWaks starts with. After that the list lives in the
 * database and admins manage it (Admin → Services), so this file is only:
 *   - what seed-trade-categories.js adds, and
 *   - the fallback while the database has none (tests, a new install).
 *
 * The first seven slugs are used by existing accounts, prices and bookings:
 * never rename a slug. frontend/src/config/categories.ts is a copy;
 * tests/categories.test.js fails if they differ.
 *
 * [slug, label, people, icon, description, search words]
 */
const STARTER_CATEGORIES = [
  ['electrical', 'Electrical', 'Electricians', 'zap', 'Wiring, sockets and switches, lighting, fault finding, consumer units and electrical repairs for homes and businesses.', ['electrician', 'wiring', 'sockets', 'lighting', 'fault', 'power']],
  ['plumbing', 'Plumbing', 'Plumbers', 'droplet', 'Pipes, leaks, taps, toilets, water tanks, pumps, PPR plumbing and water heaters.', ['plumber', 'pipes', 'leaks', 'pump', 'water heater', 'ppr']],
  ['cctv-security', 'CCTV & Security', 'CCTV & Security Installers', 'cctv', 'CCTV cameras, DVR/NVR setup, alarms, intercoms and access control.', ['cctv', 'camera', 'dvr', 'nvr', 'alarm', 'intercom', 'security']],
  ['networking-wifi', 'Networking & Wi-Fi', 'Network & Wi-Fi Technicians', 'wifi', 'Home and office networks, Wi-Fi coverage, routers, cabling and internet setup.', ['network', 'wifi', 'router', 'internet', 'cabling', 'lan']],
  ['computer-laptop-repair', 'Computer & Laptop Repair', 'Computer & Laptop Technicians', 'laptop', 'Laptop and desktop repair, screens, batteries, keyboards, upgrades, software and data recovery.', ['laptop', 'computer', 'repair', 'screen', 'battery', 'data recovery']],
  ['phone-repair', 'Phone Repair', 'Phone Repair Technicians', 'smartphone', 'Phone screens, batteries, charging ports, water damage and software repairs.', ['phone', 'screen', 'battery', 'charging port', 'water damage']],
  ['tv-home-theatre', 'TV Mounting & Home Theatre', 'TV & Home Theatre Installers', 'tv', 'TV wall mounting, home theatre and sound system installation and setup.', ['tv mounting', 'home theatre', 'sound system', 'wall mount']],
  ['solar-installation', 'Solar Installation', 'Solar Installers', 'sun', 'Solar panels, inverters, batteries, solar water heaters and maintenance.', ['solar', 'inverter', 'panels', 'solar water heater', 'battery']],
  ['appliance-repair', 'Appliance Repair', 'Appliance Repair Technicians', 'refrigerator', 'Fridges, cookers, washing machines, microwaves and other home appliances.', ['fridge', 'cooker', 'washing machine', 'microwave', 'appliance']],
  ['smart-home', 'Smart Home', 'Smart Home Installers', 'house', 'Smart lighting, smart switches, sensors and home automation setup.', ['smart home', 'automation', 'smart lighting', 'sensors']],
  ['carpentry', 'Carpentry', 'Carpenters', 'hammer', 'Furniture, doors, cabinets, roofing timber and wood repairs.', ['carpenter', 'wood', 'door', 'furniture', 'cabinet']],
  ['masonry', 'Masonry', 'Masons', 'box', 'Walls, foundations, plastering, tiling and concrete work.', ['mason', 'wall', 'tiles', 'concrete', 'plaster']],
  ['painting', 'Painting', 'Painters', 'paintbrush', 'Painting inside and outside, and wall finishes.', ['painter', 'paint', 'wall finish']],
  ['hvac', 'AC & Refrigeration', 'AC & Refrigeration Technicians', 'thermometer', 'Air conditioning, cold rooms, fridges and freezers: fitting, gas and repair.', ['ac', 'aircon', 'fridge', 'freezer', 'cooling', 'hvac']],
  ['welding', 'Welding', 'Welders', 'flame', 'Gates, grills, metal doors, stands and metal repairs.', ['welder', 'gate', 'grill', 'metal']],
  ['other', 'Something else', 'Other providers', 'settings', 'Any other kind of work.', ['other']],
];

const SLUG = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;

module.exports = { STARTER_CATEGORIES, STARTER_SLUGS: STARTER_CATEGORIES.map((c) => c[0]), SLUG };
