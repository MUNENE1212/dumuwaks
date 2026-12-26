const { spawn } = require('child_process');

/**
 * sudo -n <helper> <argv...> for the mail helpers in scripts/mail/. No shell:
 * argv goes straight to execve. stdin carries secrets and message bodies, so
 * they never show in `ps`. Resolves { code, stdout, stderr }.
 */
const SUDO = '/usr/bin/sudo';

const spawnSudo = (helper, argv, stdin, timeoutMs) =>
  new Promise((resolve, reject) => {
    const child = spawn(SUDO, ['-n', helper, ...argv], { stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: '/usr/bin:/bin' } });
    const out = [];
    let err = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout: Buffer.concat(out).toString('utf8'), stderr: err });
    });
    child.stdin.end(stdin || '');
  });

module.exports = { spawnSudo, SUDO };
