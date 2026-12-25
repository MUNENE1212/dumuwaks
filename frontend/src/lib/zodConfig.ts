import { z } from 'zod';

// zod can compile validators with `new Function`, and probes for that as soon
// as an object schema is built. The site's Content-Security-Policy forbids
// eval, so the probe would be reported as a violation on every page. Validation
// is the same without it. Imported first in main.tsx, before any schema.
z.config({ jitless: true });
