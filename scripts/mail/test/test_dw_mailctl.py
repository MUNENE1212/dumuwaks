"""
End-to-end tests for dw-mailctl. Run as root inside the test container
(Ubuntu 24.04, real postfix/postmap, real dovecot 2.3 + doveadm):

    python3 -m unittest -v test_dw_mailctl

The fixtures copy the box's layout: one Dovecot passwd file shared by
ementech.co.ke and dumuwaks.co.ke, and Postfix hash maps holding both.
"""
import importlib.machinery
import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from contextlib import redirect_stdout

HERE = os.path.dirname(os.path.abspath(__file__))
loader = importlib.machinery.SourceFileLoader("dwmailctl", os.path.join(HERE, "..", "dw-mailctl"))
spec = importlib.util.spec_from_loader("dwmailctl", loader)
M = importlib.util.module_from_spec(spec)
loader.exec_module(M)

EMENTECH_PASSWD = [
    "info@ementech.co.ke:{SHA512-CRYPT}$6$fakefakefake$notarealhashnotarealhashnotarealhash",
    "ceo@ementech.co.ke:{SSHA256}ZmFrZWZha2VmYWtlZmFrZWZha2VmYWtl",
]
EMENTECH_MAPS = {
    "mailboxes": ["info@ementech.co.ke ementech.co.ke/info/", "ceo@ementech.co.ke ementech.co.ke/ceo/"],
    "aliases": ["sales@ementech.co.ke info@ementech.co.ke", "# a comment that mentions @dumuwaks.co.ke stays"],
    "sender_login": ["info@ementech.co.ke info@ementech.co.ke"],
}


def sh(*argv, stdin=None):
    return subprocess.run(argv, input=stdin, capture_output=True, text=True, timeout=30)


def hashed(pw):
    return sh("doveadm", "pw", "-s", "SSHA256", stdin=f"{pw}\n{pw}\n").stdout.strip()


def can_login(user, pw):
    """A real IMAP LOGIN, as a mail app does. (`doveadm auth test` is not
    enough: it reports success for a nologin user and just lists the field.)
    Throwaway passwords inside the test container only."""
    import imaplib
    c = imaplib.IMAP4("127.0.0.1", 143, timeout=10)
    try:
        c.login(user, pw)
        c.logout()
        return True
    except imaplib.IMAP4.error:
        return False
    finally:
        try:
            c.shutdown()
        except Exception:
            pass


class MailctlTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        os.makedirs("/etc/dovecot", exist_ok=True)
        shutil.copy(os.path.join(HERE, "dovecot-test.conf"), "/etc/dovecot/dovecot.conf")
        # postqueue -j asks the running Postfix (showq), as on the box.
        subprocess.run(["postfix", "start"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30)

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="dwm-")
        for k in ("maildir_root", "backup_root"):
            os.makedirs(os.path.join(self.root, k))
        M.PATHS.update({
            "mailboxes": os.path.join(self.root, "virtual_mailboxes"),
            "aliases": os.path.join(self.root, "virtual_aliases"),
            "sender_login": os.path.join(self.root, "sender_login"),
            "passwd": "/etc/dovecot/passwd",  # dovecot reads this path
            "maildir_root": os.path.join(self.root, "maildir_root"),
            "backup_root": os.path.join(self.root, "backup_root"),
            "lock": os.path.join(self.root, "lock"),
        })
        self.pw = {"support": "Support-pass-0123456789", "admin": "Admin-pass-0123456789", "noreply": "Noreply-pass-0123456789"}
        dw_passwd = [f"{l}@dumuwaks.co.ke:{hashed(p)}" for l, p in self.pw.items()]
        self.write("passwd", EMENTECH_PASSWD[:1] + dw_passwd + EMENTECH_PASSWD[1:])
        os.chmod("/etc/dovecot/passwd", 0o640)
        self.write("mailboxes", EMENTECH_MAPS["mailboxes"] + [f"{l}@dumuwaks.co.ke dumuwaks.co.ke/{l}/" for l in ("noreply", "support", "admin")])
        self.write("aliases", EMENTECH_MAPS["aliases"] + [
            "hello@dumuwaks.co.ke support@dumuwaks.co.ke",
            "join@dumuwaks.co.ke support@dumuwaks.co.ke",
            "postmaster@dumuwaks.co.ke admin@dumuwaks.co.ke",
            "abuse@dumuwaks.co.ke admin@dumuwaks.co.ke",
            "dmarc@dumuwaks.co.ke admin@dumuwaks.co.ke",
            "noreply@dumuwaks.co.ke noreply@dumuwaks.co.ke,support@dumuwaks.co.ke",
        ])
        self.write("sender_login", EMENTECH_MAPS["sender_login"] + [f"{l}@dumuwaks.co.ke {l}@dumuwaks.co.ke" for l in ("noreply", "support", "admin")])
        for name in ("mailboxes", "aliases", "sender_login"):
            sh("postmap", f"hash:{M.PATHS[name]}")
        self.ementech_before = {n: self.foreign(n) for n in ("mailboxes", "aliases", "sender_login", "passwd")}
        subprocess.run(["doveadm", "stop"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        # The daemon inherits stdout: never pipe it, or communicate() waits forever.
        r = subprocess.run(["dovecot"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=20)
        self.assertEqual(r.returncode, 0)

    def tearDown(self):
        subprocess.run(["doveadm", "stop"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        # Whatever happened, no other domain's line may have changed.
        for n, before in self.ementech_before.items():
            self.assertEqual(self.foreign(n), before, f"{n}: a non-dumuwaks line changed")
        shutil.rmtree(self.root, ignore_errors=True)

    # helpers
    def write(self, name, lines):
        with open(M.PATHS[name], "w") as f:
            f.write("\n".join(lines) + "\n")

    def read(self, name):
        with open(M.PATHS[name]) as f:
            return f.read().splitlines()

    def foreign(self, name):
        return [l for l in self.read(name) if "@dumuwaks.co.ke" not in l.split(None if name != "passwd" else ":", 1)[0]]

    def q(self, name, key):
        return sh("postmap", "-q", key, f"hash:{M.PATHS[name]}").stdout.strip()

    def ctl(self, *argv, stdin=""):
        out = io.StringIO()
        old_stdin = sys.stdin
        sys.stdin = io.StringIO(stdin)
        try:
            with redirect_stdout(out):
                code = M.main(list(argv))
        finally:
            sys.stdin = old_stdin
        if argv and argv[0] not in ("list", "queue"):
            # Dovecot sees a passwd-file change by its mtime in whole seconds; a
            # second write in the same second shows up about a second later.
            # Measured: disable then enable in one second -> refused for <1.5 s.
            time.sleep(1.1)
        return code, json.loads(out.getvalue())

    # ------------------------------------------------------------ list
    def test_list_shows_only_our_domain(self):
        code, res = self.ctl("list")
        self.assertEqual(code, 0)
        self.assertEqual([m["address"] for m in res["mailboxes"]], ["admin@dumuwaks.co.ke", "noreply@dumuwaks.co.ke", "support@dumuwaks.co.ke"])
        self.assertTrue(all(m["canLogin"] and m["canSend"] for m in res["mailboxes"]))
        rights = {m["address"].split("@")[0]: (m["canResetPassword"], m["canDisable"]) for m in res["mailboxes"]}
        self.assertEqual(rights, {"admin": (True, False), "noreply": (False, False), "support": (True, False)})
        aliases = {a["address"]: a for a in res["aliases"]}
        self.assertEqual(aliases["hello@dumuwaks.co.ke"]["targets"], ["support@dumuwaks.co.ke"])
        self.assertTrue(aliases["postmaster@dumuwaks.co.ke"]["protected"])
        self.assertEqual(aliases["noreply@dumuwaks.co.ke"], {"address": "noreply@dumuwaks.co.ke", "targets": ["support@dumuwaks.co.ke"], "keepsCopy": True, "protected": False})
        self.assertNotIn("ementech", json.dumps(res))

    # ------------------------------------------------------------ add mailbox
    def test_add_mailbox_can_log_in_receive_and_send(self):
        code, res = self.ctl("add-mailbox", "wanjiku", "--actor", "u1", stdin="Wanjiku-pass-0123456789\n")
        self.assertEqual((code, res["ok"]), (0, True), res)
        self.assertEqual(self.q("mailboxes", "wanjiku@dumuwaks.co.ke"), "dumuwaks.co.ke/wanjiku/")
        self.assertEqual(self.q("sender_login", "wanjiku@dumuwaks.co.ke"), "wanjiku@dumuwaks.co.ke")
        self.assertTrue(can_login("wanjiku@dumuwaks.co.ke", "Wanjiku-pass-0123456789"))
        self.assertFalse(can_login("wanjiku@dumuwaks.co.ke", "wrong-password-0000000"))
        md = os.path.join(M.PATHS["maildir_root"], "dumuwaks.co.ke", "wanjiku")
        for sub in ("", "cur", "new", "tmp"):
            st = os.stat(os.path.join(md, sub))
            self.assertEqual((st.st_uid, oct(st.st_mode & 0o7777)), (5000, "0o2770"))
        # existing accounts still log in
        self.assertTrue(can_login("support@dumuwaks.co.ke", self.pw["support"]))
        # the password is nowhere in clear
        for name in ("passwd", "mailboxes", "aliases", "sender_login"):
            self.assertNotIn("Wanjiku-pass-0123456789", "\n".join(self.read(name)))

    def test_add_mailbox_refusals(self):
        self.assertEqual(self.ctl("add-mailbox", "support", "--actor", "u1", stdin="Long-enough-pass-0123\n")[1]["code"], "EXISTS")
        self.assertEqual(self.ctl("add-mailbox", "hello", "--actor", "u1", stdin="Long-enough-pass-0123\n")[1]["code"], "IS_ALIAS")
        self.assertEqual(self.ctl("add-mailbox", "short", "--actor", "u1", stdin="tooshort\n")[1]["code"], "WEAK_PASSWORD")
        for bad in ("../etc", "a b", "UPPER", "x@ementech.co.ke", "-lead", "trail.", "dou..ble", "", "a" * 65):
            code, res = self.ctl("add-mailbox", bad, "--actor", "u1", stdin="Long-enough-pass-0123\n")
            self.assertEqual((code, res["code"]), (2, "BAD_NAME"), bad)
        self.assertEqual(self.ctl("add-mailbox", "x", stdin="Long-enough-pass-0123\n")[1]["code"], "NO_ACTOR")
        self.assertEqual(self.ctl("add-mailbox", "x", "--actor", "bad actor;rm", stdin="Long-enough-pass-0123\n")[1]["code"], "NO_ACTOR")

    def test_a_trailing_newline_is_not_a_name(self):
        """re's `$` also matches before a final newline; "x\\n" would write two map lines."""
        before = {n: self.read(n) for n in ("mailboxes", "aliases", "sender_login", "passwd")}
        self.assertEqual(self.ctl("add-mailbox", "x\n", "--actor", "u1", stdin="Long-enough-pass-0123\n")[1]["code"], "BAD_NAME")
        self.assertEqual(self.ctl("add-alias", "x\n", "admin", "--actor", "u1")[1]["code"], "BAD_NAME")
        self.assertEqual(self.ctl("add-alias", "x", "admin", "--actor", "u1\n")[1]["code"], "NO_ACTOR")
        for n, lines in before.items():
            self.assertEqual(self.read(n), lines, n)

    # ------------------------------------------------------------ passwords
    def test_set_password_switches_logins(self):
        # Both are people's mailboxes: a handover means a new password.
        for local in ("admin", "support"):
            code, _ = self.ctl("set-password", local, "--actor", "u1", stdin=f"Brand-new-{local}-pass-99\n")
            self.assertEqual(code, 0)
            time.sleep(1.1)  # dovecot sees passwd changes by whole-second mtime
            self.assertTrue(can_login(f"{local}@dumuwaks.co.ke", f"Brand-new-{local}-pass-99"))
            self.assertFalse(can_login(f"{local}@dumuwaks.co.ke", self.pw[local]))

    def test_app_accounts_are_refused(self):
        code, res = self.ctl("set-password", "noreply", "--actor", "u1", stdin="Brand-new-pass-0123456\n")
        self.assertEqual((code, res["code"]), (2, "APP_ACCOUNT"))
        self.assertTrue(can_login("noreply@dumuwaks.co.ke", self.pw["noreply"]))
        self.assertEqual(self.ctl("set-password", "nobody", "--actor", "u1", stdin="Brand-new-pass-0123456\n")[1]["code"], "NO_MAILBOX")

    def test_password_with_colon_or_newline_is_refused(self):
        self.assertEqual(self.ctl("set-password", "admin", "--actor", "u1", stdin="has:colon:0123456789ab\n")[1]["code"], "BAD_PASSWORD")

    # ------------------------------------------------------------ disable / enable
    def test_disable_blocks_login_and_sending_but_keeps_mail(self):
        self.ctl("add-mailbox", "temp", "--actor", "u1", stdin="Temp-pass-0123456789ab\n")
        code, _ = self.ctl("disable", "temp", "--actor", "u1")
        self.assertEqual(code, 0)
        self.assertFalse(can_login("temp@dumuwaks.co.ke", "Temp-pass-0123456789ab"))
        line = [l for l in self.read("passwd") if l.startswith("temp@")][0]
        self.assertEqual(line.split(":")[7], "nologin=y reason=Mailbox_disabled")
        self.assertEqual(self.q("sender_login", "temp@dumuwaks.co.ke"), "")
        self.assertEqual(self.q("mailboxes", "temp@dumuwaks.co.ke"), "dumuwaks.co.ke/temp/")  # still receives
        listed = {m["address"]: m for m in self.ctl("list")[1]["mailboxes"]}
        self.assertTrue(listed["temp@dumuwaks.co.ke"]["disabled"])
        code, _ = self.ctl("enable", "temp", "--actor", "u1")
        self.assertEqual(code, 0)
        self.assertTrue(can_login("temp@dumuwaks.co.ke", "Temp-pass-0123456789ab"))
        self.assertEqual(self.q("sender_login", "temp@dumuwaks.co.ke"), "temp@dumuwaks.co.ke")

    def test_core_mailboxes_cannot_be_disabled(self):
        for local in ("noreply", "support", "admin"):
            self.assertEqual(self.ctl("disable", local, "--actor", "u1")[1]["code"], "PROTECTED")
            self.assertTrue(can_login(f"{local}@dumuwaks.co.ke", self.pw[local]))

    # ------------------------------------------------------------ aliases
    def test_add_and_remove_alias(self):
        code, res = self.ctl("add-alias", "sales", "support,admin@dumuwaks.co.ke", "--actor", "u1")
        self.assertEqual(code, 0, res)
        self.assertEqual(self.q("aliases", "sales@dumuwaks.co.ke"), "support@dumuwaks.co.ke,admin@dumuwaks.co.ke")
        code, _ = self.ctl("remove-alias", "sales", "--actor", "u1")
        self.assertEqual(code, 0)
        self.assertEqual(self.q("aliases", "sales@dumuwaks.co.ke"), "")
        self.assertEqual(self.q("aliases", "hello@dumuwaks.co.ke"), "support@dumuwaks.co.ke")

    def test_alias_refusals(self):
        self.assertEqual(self.ctl("add-alias", "x", "someone@gmail.com", "--actor", "u1")[1]["code"], "EXTERNAL")
        self.assertEqual(self.ctl("add-alias", "x", "nosuchbox", "--actor", "u1")[1]["code"], "NO_TARGET")
        self.assertEqual(self.ctl("add-alias", "support", "admin", "--actor", "u1")[1]["code"], "IS_MAILBOX")
        self.assertEqual(self.ctl("remove-alias", "postmaster", "--actor", "u1")[1]["code"], "PROTECTED")
        self.assertEqual(self.ctl("remove-alias", "abuse", "--actor", "u1")[1]["code"], "PROTECTED")
        self.assertEqual(self.ctl("remove-alias", "support", "--actor", "u1")[1]["code"], "NO_ALIAS")
        self.assertEqual(self.ctl("add-alias", "x", ",".join(["admin"] * 11), "--actor", "u1")[1]["code"], "BAD_TARGETS")

    # ------------------------------------------------------------ safety
    def test_backups_are_taken(self):
        self.ctl("add-alias", "sales", "support", "--actor", "u1")
        dirs = os.listdir(M.PATHS["backup_root"])
        self.assertEqual(len(dirs), 1)
        self.assertIn("virtual_aliases", os.listdir(os.path.join(M.PATHS["backup_root"], dirs[0])))

    def test_refuses_if_another_domain_line_would_change(self):
        s = M.State()
        tampered = [l.replace("info@ementech.co.ke:", "info@ementech.co.ke:X") for l in s.pw_lines]
        with self.assertRaises(RuntimeError):
            M.install_passwd(s.pw_lines, tampered)

    def test_one_change_at_a_time(self):
        import fcntl
        with open(M.PATHS["lock"], "w") as held:
            fcntl.flock(held, fcntl.LOCK_EX)
            self.assertEqual(self.ctl("add-alias", "sales", "support", "--actor", "u1")[1]["code"], "BUSY")

    def test_usage(self):
        self.assertEqual(self.ctl("rm", "-rf", "/")[1]["code"], "USAGE")
        self.assertEqual(self.ctl("disable")[1]["code"], "USAGE")
        self.assertEqual(self.ctl("disable", "a", "b", "--actor", "u1")[1]["code"], "USAGE")

    def test_queue_counts_only_our_domain(self):
        code, res = self.ctl("queue")
        self.assertEqual(code, 0, res)
        self.assertEqual(res["domain"], "dumuwaks.co.ke")
        self.assertIn("queued", res)


if __name__ == "__main__":
    unittest.main()
