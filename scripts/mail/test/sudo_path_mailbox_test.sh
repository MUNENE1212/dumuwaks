#!/usr/bin/env bash
# The real path the backend takes for the inbox: appuser -> sudo -n -> dw-mailbox,
# with the box's sudo defaults (env_reset, use_pty, secure_path).
set -euo pipefail
cd "$(dirname "$0")"
install -o root -g root -m 0755 ../dw-mailbox /usr/local/sbin/dw-mailbox
printf 'Defaults\tenv_reset\nDefaults\tuse_pty\nDefaults\tsecure_path="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"\n' > /etc/sudoers.d/00-box-defaults
install -o root -g root -m 0440 ../sudoers.d-dw-mailbox /etc/sudoers.d/dw-mailbox
visudo -cf /etc/sudoers.d/dw-mailbox
cp dovecot-test.conf /etc/dovecot/dovecot.conf
echo 'support@dumuwaks.co.ke:{SSHA256}ZmFrZWZha2VmYWtlZmFrZWZha2VmYWtl' > /etc/dovecot/passwd
echo 'support@dumuwaks.co.ke dumuwaks.co.ke/support/' > /etc/postfix/virtual_mailboxes
mkdir -p /var/mail/vhosts && chown vmail:vmail /var/mail/vhosts
dovecot
printf 'From: a@example.com\nSubject: Hi\n\nHello\n' | doveadm save -u support@dumuwaks.co.ke -m INBOX
as_app() { sudo -u appuser -- "$@"; }
echo "--- folders and list as appuser"
as_app sudo -n /usr/local/sbin/dw-mailbox folders support < /dev/null
as_app sudo -n /usr/local/sbin/dw-mailbox list support INBOX 1 < /dev/null | grep -q '"subject": "Hi"'
echo "--- appuser cannot run anything else as root"
if as_app sudo -n /usr/bin/doveadm fetch -u support@dumuwaks.co.ke text mailbox INBOX all >/dev/null 2>&1; then echo "TOO BROAD"; exit 1; else echo "refused, good"; fi
if as_app sudo -n /bin/cat /etc/shadow >/dev/null 2>&1; then echo "TOO BROAD"; exit 1; else echo "refused, good"; fi
echo "SUDO PATH OK"
