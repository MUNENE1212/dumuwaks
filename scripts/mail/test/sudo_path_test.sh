#!/usr/bin/env bash
# The real path the backend takes: appuser -> sudo -n -> helper, password on
# stdin, with the box's sudo defaults (env_reset, use_pty, secure_path).
set -euo pipefail
cd "$(dirname "$0")"
install -o root -g root -m 0755 ../dw-mailctl /usr/local/sbin/dw-mailctl
printf 'Defaults\tenv_reset\nDefaults\tuse_pty\nDefaults\tsecure_path="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"\n' > /etc/sudoers.d/00-box-defaults
install -o root -g root -m 0440 ../sudoers.d-dw-mailctl /etc/sudoers.d/dw-mailctl
visudo -cf /etc/sudoers.d/dw-mailctl
for f in virtual_mailboxes virtual_aliases sender_login; do : > /etc/postfix/$f; postmap hash:/etc/postfix/$f; done
mkdir -p /var/mail/vhosts && chown vmail:vmail /var/mail/vhosts
as_app() { sudo -u appuser -- "$@"; }
echo "--- list"
as_app sudo -n /usr/local/sbin/dw-mailctl list < /dev/null
echo "--- add-mailbox (password on stdin, like the backend)"
P=$(head -c 18 /dev/urandom | base64 | tr '+/' '-_')
printf '%s\n' "$P" | as_app sudo -n /usr/local/sbin/dw-mailctl add-mailbox wanjiku --actor test
grep -c "^wanjiku@dumuwaks.co.ke:{SSHA256}" /etc/dovecot/passwd
if grep -q "$P" /etc/dovecot/passwd /var/log/* 2>/dev/null; then echo "PASSWORD IN CLEAR"; exit 1; fi
echo "--- appuser cannot run anything else as root"
if as_app sudo -n /bin/cat /etc/shadow >/dev/null 2>&1; then echo "TOO BROAD"; exit 1; else echo "refused, good"; fi
if as_app sudo -n /usr/local/sbin/dw-mailctl-evil 2>/dev/null; then echo "TOO BROAD"; exit 1; else echo "other paths refused, good"; fi
echo "SUDO PATH OK"
