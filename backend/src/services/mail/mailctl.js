const fs = require('fs');
const { spawn } = require('child_process');

/**
 * Runs the root helper /usr/local/sbin/dw-mailctl (scripts/mail/) through
 * `sudo -n`. The backend user may run that one program and nothing else
 * (scripts/mail/sudoers.d-dw-mailctl).
 *
 * - No shell: argv goes straight to execve, so nothing is interpreted.
 * - A password only ever travels on stdin: never argv (visible in `ps`),
 *   never logged, never in the error text.
 * - The helper prints one JSON object; exit 0 ok, 2 refused, 1 failed.
 */

const HELPER = process.env.MAILCTL_BIN || '/usr/local/sbin/dw-mailctl';
const SUDO = '/usr/bin/sudo';
const TIMEOUT_MS = 30 * 1000;

class MailctlError extends Error {
  constructor(code, message, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const BAD_REQUEST = new Set(['BAD_NAME', 'BAD_TARGETS', 'EXTERNAL', 'WEAK_PASSWORD', 'BAD_PASSWORD', 'USAGE', 'NO_ACTOR']);
const NOT_FOUND = new Set(['NO_MAILBOX', 'NO_ALIAS', 'NO_TARGET']);

const statusFor = (code) => (BAD_REQUEST.has(code) ? 400 : NOT_FOUND.has(code) ? 404 : 409);

const installed = () => fs.existsSync(HELPER);

/** The real runner: sudo -n <helper> <argv...>, stdin optional. */
const spawnRunner = (argv, stdin) =>
  new Promise((resolve, reject) => {
    const child = spawn(SUDO, ['-n', HELPER, ...argv], { stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: '/usr/bin:/bin' } });
    let out = '';
    let err = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout: out, stderr: err });
    });
    child.stdin.end(stdin || '');
  });

let runner = spawnRunner;

/**
 * run('add-mailbox', ['wanjiku'], { actor, password }) -> helper's JSON result.
 * Throws MailctlError with an HTTP status.
 */
async function run(verb, args = [], { actor, password } = {}) {
  if (runner === spawnRunner && !installed()) {
    throw new MailctlError('NOT_INSTALLED', 'Mailbox control is not installed on the mail server yet.', 503);
  }
  const argv = [verb, ...args.map(String)];
  if (actor) argv.push('--actor', String(actor));
  let res;
  try {
    res = await runner(argv, password ? `${password}\n` : '');
  } catch (e) {
    throw new MailctlError('UNAVAILABLE', `Could not run the mail helper (${e.code || e.name}).`, 503);
  }
  let parsed = null;
  try {
    parsed = JSON.parse(String(res.stdout).trim().split('\n').pop());
  } catch {
    // sudo refusing (no rule) prints to stderr and nothing on stdout
  }
  if (!parsed) {
    const sudoRefused = /password is required|not allowed|sudoers/i.test(res.stderr || '');
    throw new MailctlError(
      sudoRefused ? 'NOT_PERMITTED' : 'BAD_OUTPUT',
      sudoRefused ? 'The server does not let the app run the mail helper yet (sudo rule missing).' : 'The mail helper gave no answer.',
      503
    );
  }
  if (res.code === 0 && parsed.ok) return parsed;
  if (res.code === 2) throw new MailctlError(parsed.code || 'REFUSED', parsed.message || 'Refused.', statusFor(parsed.code));
  throw new MailctlError(parsed.code || 'FAILED', parsed.message || 'The change failed. Nothing was half-applied: the helper writes atomically.', 502);
}

module.exports = {
  run,
  MailctlError,
  installed,
  HELPER,
  /** Tests only. */
  _setRunner: (fn) => {
    runner = fn || spawnRunner;
  },
};
