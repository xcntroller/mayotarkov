"""Private host bootstrap and renewal against real certificates in temporary volumes."""
import os
from pathlib import Path
import shutil
import stat
import subprocess
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "issue-certificates.sh"


@unittest.skipUnless(os.name == "posix" and shutil.which("openssl"), "requires POSIX and OpenSSL")
class JournalIssuer(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.storage = Path(temp.name) / "authority-volume"
        self.certs = Path(temp.name) / "serving-volume"
        self.storage.mkdir()
        self.certs.mkdir()
        self.ca = self.storage / "authority" / "root.crt"
        self.leaf = self.certs / "leaf.crt"

    def issue(self, name):
        env = dict(os.environ, MAYOTARKOV_HOST=name, MAYOTARKOV_CA_STORAGE=str(self.storage),
                   MAYOTARKOV_LEAF_STORAGE=str(self.certs))
        return subprocess.run(["sh", str(SCRIPT), "--once"], check=True, env=env, capture_output=True)

    def verify(self, name, flag="-verify_hostname"):
        subprocess.run(["openssl", "verify", flag, name, "-CAfile", self.certs / "root.crt", self.leaf],
                       check=True, capture_output=True)

    def test_existing_trust_survives_restarts_name_changes_and_leaf_expiry(self):
        self.issue("journal.test")
        self.verify("journal.test")
        public_root = self.ca.read_bytes()
        first = self.leaf.read_bytes()
        self.issue("journal.test")
        self.assertEqual(self.leaf.read_bytes(), first)
        self.assertEqual({p.name for p in self.certs.iterdir()}, {"root.crt", "leaf.crt", "leaf.key"})
        self.assertEqual(stat.S_IMODE((self.ca.parent / "root.key").stat().st_mode), 0o600)

        # A renamed host gets a usable leaf without distributing another CA.
        self.issue("192.0.2.14")
        self.verify("192.0.2.14", "-verify_ip")
        self.assertNotEqual(self.leaf.read_bytes(), first)
        self.assertEqual(self.ca.read_bytes(), public_root)

        # Put a trusted leaf inside the 30-day renewal window.
        csr = self.certs / "test.csr"
        subprocess.run(["openssl", "req", "-new", "-key", self.certs / "leaf.key", "-subj", "/CN=journal.test",
                        "-addext", "subjectAltName=DNS:journal.test", "-out", csr], check=True, capture_output=True)
        subprocess.run(["openssl", "x509", "-req", "-in", csr, "-CA", self.ca, "-CAkey", self.ca.parent / "root.key",
                        "-set_serial", "42", "-copy_extensions", "copy", "-days", "1", "-out", self.leaf],
                       check=True, capture_output=True)
        short_lived = self.leaf.read_bytes()
        self.issue("journal.test")
        self.verify("journal.test")
        self.assertNotEqual(self.leaf.read_bytes(), short_lived)
        self.assertEqual(public_root, (self.certs / "root.crt").read_bytes())
        subprocess.run(["openssl", "x509", "-in", self.leaf, "-checkend", str(80 * 86400), "-noout"],
                       check=True, capture_output=True)

    def test_mismatched_valid_leaf_key_is_repaired_on_restart(self):
        self.issue("journal.test")
        original_root = self.ca.read_bytes()
        original_leaf = self.leaf.read_bytes()
        key = self.certs / "leaf.key"
        subprocess.run(["openssl", "genpkey", "-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-256",
                        "-out", key], check=True, capture_output=True)
        recovered_key = key.read_bytes()
        self.issue("journal.test")
        self.verify("journal.test")
        self.assertNotEqual(self.leaf.read_bytes(), original_leaf)
        self.assertEqual(key.read_bytes(), recovered_key)
        self.assertEqual(self.ca.read_bytes(), original_root)

    def test_incomplete_ca_volume_is_preserved_and_refused(self):
        self.issue("journal.test")
        (self.ca.parent / "root.key").unlink()
        public_root = self.ca.read_bytes()
        with self.assertRaises(subprocess.CalledProcessError):
            self.issue("journal.test")
        self.assertEqual(public_root, self.ca.read_bytes())


if __name__ == "__main__":
    unittest.main()
