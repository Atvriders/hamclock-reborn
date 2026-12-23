// Settings from outside are called HAMHQ_…. Before the site had that name they were
// called HAMCLOCK_…, and whoever still sets those doesn't have to change anything.
/** What is set for a name given without its beginning: env('CACHE_DIR'). Empty counts as not set. */
export const env = (name) => process.env[`HAMHQ_${name}`] || process.env[`HAMCLOCK_${name}`] || undefined;
