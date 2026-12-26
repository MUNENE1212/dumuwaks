"""
End-to-end tests for dw-mailbox, as root in the test container (real Dovecot
2.3 and doveadm, mail stored as on the box). sendmail is replaced by a small
recorder, so nothing leaves the container.

    python3 -m unittest -v test_dw_mailbox
"""
import base64
import importlib.machinery
import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from email.message import EmailMessage

HERE = os.path.dirname(os.path.abspath(__file__))
loader = importlib.machinery.SourceFileLoader("dwmailbox", os.path.join(HERE, "..", "dw-mailbox"))
spec = importlib.util.spec_from_loader("dwmailbox", loader)
M = importlib.util.module_from_spec(spec)
loader.exec_module(M)

SUPPORT = "support@dumuwaks.co.ke"
EMENTECH = "info@ementech.co.ke"


def sh(*argv, stdin=None):
    return subprocess.run(argv, input=stdin, capture_output=True, timeout=30)


def deliver(user, msg, folder="INBOX"):
    r = sh("doveadm", "save", "-u", user, "-m", folder, stdin=msg.as_bytes() if hasattr(msg, "as_bytes") else msg)
    assert r.returncode == 0, r.stderr


def simple(subject="Hello", body="Habari, my booking", frm="Wanjiru <wanjiru@example.com>", html=None, attach=None):
    m = EmailMessage()
    m["From"] = frm
    m["To"] = SUPPORT
    m["Subject"] = subject
    m["Message-ID"] = f"<{abs(hash((subject, body)))}@example.com>"
    m.set_content(body)
    if html:
        m.add_alternative(html, subtype="html")
    if attach:
        m.add_attachment(attach[1], maintype="application", subtype="pdf", filename=attach[0])
    return m


class MailboxTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        shutil.copy(os.path.join(HERE, "dovecot-test.conf"), "/etc/dovecot/dovecot.conf")
        # Same layout as the box: one passwd file for both domains (dummy hashes).
        with open("/etc/dovecot/passwd", "w") as f:
            for u in ("info@ementech.co.ke", SUPPORT, "noreply@dumuwaks.co.ke", "admin@dumuwaks.co.ke"):
                f.write(f"{u}:{{SSHA256}}ZmFrZWZha2VmYWtlZmFrZWZha2VmYWtl\n")
        # doveadm asks the running Dovecot's auth for users, as on the box.
        subprocess.run(["dovecot"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30)

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="dwb-")
        shutil.rmtree("/var/mail/vhosts", ignore_errors=True)
        os.makedirs("/var/mail/vhosts")
        shutil.chown("/var/mail/vhosts", "vmail", "vmail")
        maps = os.path.join(self.root, "virtual_mailboxes")
        with open(maps, "w") as f:
            f.write("info@ementech.co.ke ementech.co.ke/info/\nsupport@dumuwaks.co.ke dumuwaks.co.ke/support/\n"
                    "noreply@dumuwaks.co.ke dumuwaks.co.ke/noreply/\nadmin@dumuwaks.co.ke dumuwaks.co.ke/admin/\n")
        self.sent = os.path.join(self.root, "sent")
        fake = os.path.join(self.root, "sendmail")
        with open(fake, "w") as f:
            f.write(f"#!/bin/sh\nprintf '%s\\n' \"$@\" > {self.sent}.argv\ncat > {self.sent}.eml\n")
        os.chmod(fake, 0o755)
        M.PATHS["mailboxes"] = maps
        M.BIN["sendmail"] = fake
        M.BIN["logger"] = "/bin/true"

    def call(self, *argv, stdin=""):
        old = sys.stdin
        sys.stdin = io.StringIO(stdin)
        out = io.StringIO()
        try:
            with redirect_stdout(out):
                code = M.main(list(argv))
        finally:
            sys.stdin = old
        return code, json.loads(out.getvalue().strip().splitlines()[-1])

    # ------------------------------------------------------------- reading
    def test_folders_list_read_without_marking_read(self):
        deliver(SUPPORT, simple("First"))
        deliver(SUPPORT, simple("Second", html="<p>Hi <b>there</b> <a href='https://x.example'>link</a></p><script>bad()</script>"))
        code, out = self.call("folders", "support")
        self.assertEqual(code, 0, out)
        inbox = next(f for f in out["folders"] if f["name"] == "INBOX")
        self.assertEqual((inbox["messages"], inbox["unseen"]), (2, 2))
        code, out = self.call("list", "support", "INBOX", "1")
        self.assertEqual([m["subject"] for m in out["messages"]], ["Second", "First"])
        self.assertEqual(out["messages"][0]["from"], {"name": "Wanjiru", "email": "wanjiru@example.com"})
        self.assertFalse(out["messages"][0]["seen"])
        code, out = self.call("read", "support", "INBOX", str(out["messages"][0]["uid"]))
        self.assertEqual(code, 0, out)
        self.assertIn("Habari, my booking", out["text"])  # the plain part is preferred
        self.assertFalse(out["seen"], "reading through the helper must not mark it read")

    def test_html_only_becomes_text(self):
        m = EmailMessage()
        m["From"] = "a@example.com"
        m["Subject"] = "=?utf-8?b?" + base64.b64encode("Ombi la kazi – fundi".encode()).decode() + "?="
        m.set_content("<p>Hi <b>there</b> <a href='https://x.example'>link</a></p><script>alert(1)</script>", subtype="html")
        deliver(SUPPORT, m)
        _, lst = self.call("list", "support", "INBOX", "1")
        self.assertEqual(lst["messages"][0]["subject"], "Ombi la kazi – fundi")
        _, out = self.call("read", "support", "INBOX", str(lst["messages"][0]["uid"]))
        self.assertIn("Hi there link (https://x.example)", out["text"])
        self.assertNotIn("<", out["text"])
        self.assertNotIn("alert", out["text"])

    def test_attachment_listed_and_fetched(self):
        deliver(SUPPORT, simple("Quote", attach=("quote.pdf", b"%PDF-1.4 fake")))
        _, lst = self.call("list", "support", "INBOX", "1")
        u = str(lst["messages"][0]["uid"])
        _, out = self.call("read", "support", "INBOX", u)
        self.assertEqual(out["attachments"], [{"n": 0, "name": "quote.pdf", "type": "application/pdf", "size": 13}])
        _, a = self.call("attachment", "support", "INBOX", u, "0")
        self.assertEqual(base64.b64decode(a["data"]), b"%PDF-1.4 fake")
        self.assertEqual(self.call("attachment", "support", "INBOX", u, "1")[1]["code"], "NO_PART")

    def test_paging(self):
        for i in range(27):
            deliver(SUPPORT, simple(f"m{i}", body=str(i)))
        _, p1 = self.call("list", "support", "INBOX", "1")
        _, p2 = self.call("list", "support", "INBOX", "2")
        self.assertEqual((p1["total"], p1["pages"], len(p1["messages"]), len(p2["messages"])), (27, 2, 25, 2))
        self.assertEqual(p2["messages"][-1]["subject"], "m0")

    # ------------------------------------------------------------- changing
    def test_flag_and_move_but_never_delete(self):
        deliver(SUPPORT, simple())
        _, lst = self.call("list", "support", "INBOX", "1")
        u = str(lst["messages"][0]["uid"])
        self.assertEqual(self.call("flag", "support", "INBOX", u, "seen", "--actor", "t")[0], 0)
        self.assertTrue(self.call("list", "support", "INBOX", "1")[1]["messages"][0]["seen"])
        self.assertEqual(self.call("move", "support", "INBOX", u, "Archives", "--actor", "t")[0], 0)  # created on first use
        self.assertEqual(self.call("list", "support", "INBOX", "1")[1]["total"], 0)
        self.assertEqual(self.call("list", "support", "Archives", "1")[1]["total"], 1)
        self.assertEqual(self.call("move", "support", "INBOX", u, "Trash", "--actor", "t")[1]["code"], "NO_MESSAGE")
        self.assertEqual(self.call("move", "support", "Archives", "1", "Expunge", "--actor", "t")[1]["code"], "BAD_FOLDER")
        self.assertNotIn("delete", M.VERBS)
        self.assertNotIn("expunge", M.VERBS)
        self.assertEqual(self.call("flag", "support", "INBOX", u, "seen")[1]["code"], "NO_ACTOR")

    # ------------------------------------------------------------- sending
    def test_send_builds_the_message_itself_and_keeps_a_copy(self):
        deliver(SUPPORT, simple("Help"))
        _, lst = self.call("list", "support", "INBOX", "1")
        code, out = self.call("send", "support", "--actor", "t", stdin=json.dumps({
            "to": ["wanjiru@example.com"], "subject": "Re: Help", "text": "Pole! We have fixed it.\n\nDumuWaks",
            "inReplyTo": "<1@example.com>", "references": ["<0@example.com>"], "replyTo": {"folder": "INBOX", "uid": lst["messages"][0]["uid"]},
        }))
        self.assertEqual(code, 0, out)
        self.assertTrue(out["savedToSent"])
        argv = open(self.sent + ".argv").read().split("\n")
        self.assertEqual(argv[:5], ["-i", "-f", SUPPORT, "--", "wanjiru@example.com"])
        eml = open(self.sent + ".eml").read()
        self.assertIn("From: DumuWaks Support <support@dumuwaks.co.ke>", eml)
        self.assertIn("In-Reply-To: <1@example.com>", eml)
        self.assertIn("References: <0@example.com> <1@example.com>", eml)
        sent = self.call("list", "support", "Sent", "1")[1]["messages"]
        self.assertEqual((sent[0]["subject"], sent[0]["seen"]), ("Re: Help", True))
        self.assertTrue(self.call("list", "support", "INBOX", "1")[1]["messages"][0]["answered"])

    def test_send_refuses_injection_and_strangers(self):
        def send(local, **req):
            base = {"to": ["a@example.com"], "subject": "Hi", "text": "Hello"}
            base.update(req)
            return self.call("send", local, "--actor", "t", stdin=json.dumps(base))[1].get("code")
        self.assertEqual(send("support", subject="Hi\r\nBcc: victim@example.com"), "BAD_MESSAGE")
        self.assertEqual(send("support", to=["a@example.com\r\nBcc: v@example.com"]), "BAD_ADDRESS")
        self.assertEqual(send("support", to=["Someone <a@example.com>"]), "BAD_ADDRESS")
        self.assertEqual(send("support", to=[f"p{i}@example.com" for i in range(21)]), "TOO_MANY")
        self.assertEqual(send("support", fromName="Bank <x@bank.com>"), "BAD_MESSAGE")
        self.assertEqual(send("support", inReplyTo="nope"), "BAD_MESSAGE")
        self.assertEqual(send("noreply"), "NOT_FROM_HERE")
        self.assertFalse(os.path.exists(self.sent + ".eml"), "nothing refused may reach sendmail")

    # ------------------------------------------------------------- the fence
    def test_only_our_real_mailboxes(self):
        deliver(EMENTECH, simple("Private ementech"))
        for local in ("info", "../ementech.co.ke/info", "Support", "hello", "support\n"):
            code, out = self.call("list", local, "INBOX", "1")
            self.assertEqual(code, 2, local)
            self.assertIn(out["code"], {"BAD_NAME", "NO_MAILBOX"})
        self.assertEqual(self.call("list", "support", "../../ementech.co.ke/info", "1")[1]["code"], "BAD_FOLDER")
        self.assertEqual(self.call("read", "support", "INBOX", "1 OR ALL")[1]["code"], "BAD_UID")
        self.assertEqual(self.call("read", "support", "INBOX", "-1")[1]["code"], "BAD_UID")


if __name__ == "__main__":
    unittest.main()
