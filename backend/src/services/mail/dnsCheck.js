const dns = require('dns');

/**
 * Read the sending domain's mail DNS and say, for each record, whether it is
 * there and whether it does its job. Used by the admin health panel; nothing
 * here can change DNS.
 *
 *   spf    TXT @            must authorise our server (mx, a or ip4:<server ip>)
 *   dkim   TXT <sel>._domainkey  must publish a key (p=…)
 *   dmarc  TXT _dmarc       must exist; the policy is reported
 *   mx     MX  @            where inbound mail goes
 *
 * Verdicts: ok | missing | wrong | error (lookup failed: try again).
 */

const TIMEOUT_MS = 4000;

function makeResolver() {
  const r = new dns.promises.Resolver({ timeout: TIMEOUT_MS, tries: 2 });
  // Public resolvers: the box's own resolver may cache an old answer for hours.
  r.setServers(['1.1.1.1', '8.8.8.8']);
  return r;
}

const joinTxt = (records) => records.map((chunks) => chunks.join(''));
const notFound = (e) => ['ENOTFOUND', 'ENODATA', 'ENODOMAIN'].includes(e && e.code);

async function txt(resolver, name) {
  try {
    return { records: joinTxt(await resolver.resolveTxt(name)) };
  } catch (e) {
    if (notFound(e)) return { records: [] };
    return { error: e.code || 'EDNS' };
  }
}

function judgeSpf(records, serverIp) {
  const spf = records.filter((r) => /^v=spf1\b/i.test(r));
  if (spf.length === 0) return { verdict: 'missing' };
  if (spf.length > 1) return { verdict: 'wrong', record: spf.join(' | '), reason: 'More than one SPF record: receivers treat that as an error.' };
  const record = spf[0];
  const terms = record.toLowerCase().split(/\s+/);
  const authorises = terms.includes('mx') || terms.includes('+mx') || terms.includes('a') || terms.includes('+a') ||
    (serverIp && terms.includes(`ip4:${serverIp}`));
  if (!authorises) return { verdict: 'wrong', record, reason: `Does not authorise our mail server${serverIp ? ` (${serverIp})` : ''}.` };
  return { verdict: 'ok', record };
}

function judgeDkim(records) {
  const rec = records.find((r) => /\bp=/i.test(r));
  if (!rec) return { verdict: 'missing' };
  const p = (rec.match(/\bp=([A-Za-z0-9+/=]*)/i) || [])[1] || '';
  if (!p) return { verdict: 'wrong', reason: 'The key is empty (p=): the key was revoked.' };
  return { verdict: 'ok', keyStart: p.slice(0, 16), keyLength: p.length };
}

function judgeDmarc(records) {
  const rec = records.find((r) => /^v=DMARC1\b/i.test(r));
  if (!rec) return { verdict: 'missing' };
  const policy = ((rec.match(/\bp=(\w+)/i) || [])[1] || '').toLowerCase();
  if (!['none', 'quarantine', 'reject'].includes(policy)) return { verdict: 'wrong', record: rec, reason: 'No valid p= policy.' };
  return { verdict: 'ok', record: rec, policy };
}

async function checkMailDns({ domain, selector = 'mail', serverIp, resolver = makeResolver() } = {}) {
  const [root, dkim, dmarc, mx] = await Promise.all([
    txt(resolver, domain),
    txt(resolver, `${selector}._domainkey.${domain}`),
    txt(resolver, `_dmarc.${domain}`),
    resolver.resolveMx(domain).then((r) => ({ records: r }), (e) => (notFound(e) ? { records: [] } : { error: e.code || 'EDNS' })),
  ]);
  const verdictOf = (res, judge) => (res.error ? { verdict: 'error', reason: res.error } : judge(res.records));
  return {
    domain,
    checkedAt: new Date(),
    spf: verdictOf(root, (r) => judgeSpf(r, serverIp)),
    dkim: { selector, ...verdictOf(dkim, judgeDkim) },
    dmarc: verdictOf(dmarc, judgeDmarc),
    mx: mx.error
      ? { verdict: 'error', reason: mx.error }
      : mx.records.length
      ? { verdict: 'ok', hosts: mx.records.sort((a, b) => a.priority - b.priority).map((m) => `${m.priority} ${m.exchange}`) }
      : { verdict: 'missing' },
  };
}

module.exports = { checkMailDns, judgeSpf, judgeDkim, judgeDmarc };
