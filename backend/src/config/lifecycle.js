/**
 * The process's own lifecycle: timers that must stop and a flag that says the
 * process is shutting down.
 *
 * On a deploy the old process is stopped once the new one is ready. Its
 * timers kept querying after the database closed (a burst of
 * MongoClientClosedError in every deploy), and its socket disconnect handlers
 * marked everyone offline while they were already reconnecting to the new one.
 *
 * Kept apart from config/socket on purpose: the socket handlers use it, and
 * config/socket loads them while it is still loading.
 */
const timers = new Set();
let stopping = false;

/** setInterval that shutdown clears. */
function every(ms, fn) {
  const t = setInterval(fn, ms);
  timers.add(t);
  return t;
}

/** Stop one timer made by every(). */
function cancel(t) {
  if (!t) return;
  clearInterval(t);
  timers.delete(t);
}

/** Clear every timer and mark the process as stopping. Safe to call twice. */
function beginShutdown() {
  stopping = true;
  for (const t of timers) clearInterval(t);
  timers.clear();
}

const isShuttingDown = () => stopping;

/** For tests. */
function _reset() {
  beginShutdown();
  stopping = false;
}

module.exports = { every, cancel, beginShutdown, isShuttingDown, _reset, _timers: timers };
