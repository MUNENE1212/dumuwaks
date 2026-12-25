/**
 * PM2 settings for the DumuWaks API in production, as it runs on the VPS.
 *
 * The release manager (scripts/deploy/dumuwaks-deploy) switches the
 * /var/www/dumuwaks/backend symlink to the new release and runs
 * `pm2 reload dumuwaks-backend`. In cluster mode with wait_ready, PM2 starts
 * the new process, waits for its 'ready' message (sent by server.js once the
 * database is connected and the port is open) and only then stops the old
 * one: the API stays up through a deploy. In fork mode a reload was a stop
 * and a start, about 25 seconds of 502s each time.
 *
 * One instance: the jobs, the socket rooms and the in-memory rate limits
 * assume one process. During a reload two run for a few seconds; the jobs
 * hold Mongo locks for that.
 *
 * Logs: in cluster mode the process opens its own log files, as appuser, so
 * they cannot live under /root/.pm2 (fork mode had the PM2 daemon write them).
 * On 25 Dec the first switch failed on exactly that: the worker exited before
 * any code ran, and the API was down for almost three minutes until the
 * previous setup was restored.
 *
 * Apply once on the server (root), then save so a reboot keeps it:
 *   install -d -o appuser -g appuser -m 750 /var/log/dumuwaks
 *   install -m 644 scripts/deploy/logrotate-dumuwaks /etc/logrotate.d/dumuwaks
 *   pm2 delete dumuwaks-backend
 *   pm2 start /var/www/dumuwaks/backend/ecosystem.config.js
 *   pm2 save
 * After that, deploys only reload.
 */
module.exports = {
  apps: [
    {
      name: 'dumuwaks-backend',
      cwd: '/var/www/dumuwaks/backend', // symlink to the live release, read again on every reload
      script: 'src/server.js',
      exec_mode: 'cluster',
      instances: 1,
      uid: 'appuser',
      gid: 'appuser',
      // NODE_ENV and the rest come from backend/.env (shared/backend.env)

      wait_ready: true, // server.js sends 'ready' after the database connects
      listen_timeout: 60 * 1000, // boot takes ~25 s; give up on a new process after 60
      kill_timeout: 15 * 1000, // server.js forces its own exit after 10 s
      max_memory_restart: '600M',
      autorestart: true,
      min_uptime: '20s',
      max_restarts: 10,
      restart_delay: 2000,

      merge_logs: true,
      log_date_format: 'YYYY-MM-DDTHH:mm:ss',
      // Written by the process itself (appuser): see the note above
      out_file: '/var/log/dumuwaks/backend-out.log',
      error_file: '/var/log/dumuwaks/backend-error.log',
    },
  ],
};
