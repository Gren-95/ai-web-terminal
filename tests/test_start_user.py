"""host/start.sh: the login name from the auth proxy, with the visitor's address and port the
proxy may add ("name|address|port"). The lines that split it are taken from start.sh itself and
run with sh, so the test follows the script."""
import hashlib
import os
import pathlib
import subprocess
import tempfile
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parent.parent / "host" / "start.sh"


def split_block():
    lines = SCRIPT.read_text().splitlines()
    start = next(i for i, line in enumerate(lines) if line.startswith('WEB_USER="${TTYD_USER'))
    end = next(i for i in range(start, len(lines)) if lines[i].startswith("unset TTYD_USER"))
    return "\n".join(lines[start:end])


def split(value):
    code = split_block() + '\nprintf "%s\\n%s\\n%s\\n%s" "$WEB_USER" "$WEB_ADDRESS" "$WEB_PORT" "$WEB_DEVICE"'
    env = {"PATH": "/usr/bin:/bin"} | ({} if value is None else {"TTYD_USER": value})
    out = subprocess.run(["sh", "-c", code], env=env, capture_output=True, text=True, check=True).stdout
    return tuple(out.split("\n"))


class SplitUser(unittest.TestCase):
    def test_a_plain_name_stays_as_it_is(self):
        self.assertEqual(split("alice"), ("alice", "", "", ""))

    def test_no_header_is_unknown(self):
        self.assertEqual(split(None), ("unknown", "", "", ""))

    def test_name_address_and_port(self):
        self.assertEqual(split("alice|192.168.1.20|51234"), ("alice", "192.168.1.20", "51234", ""))

    def test_an_ipv6_address(self):
        self.assertEqual(split("alice|2001:db8::1|443"), ("alice", "2001:db8::1", "443", ""))

    def test_only_characters_of_an_address_and_a_port_are_kept(self):
        user, address, port, device = split("alice|1.2.3.4;rm -rf /|12a34$(id)")
        self.assertEqual((user, address, port, device), ("alice", "1.2.3.4f", "1234", ""))

    def test_a_name_with_a_bar_keeps_the_rest_as_the_name(self):
        self.assertEqual(split("a|b|10.0.0.1|80"), ("a|b", "10.0.0.1", "80", ""))


    def test_a_trusted_device_key_comes_last(self):
        self.assertEqual(split("alice|10.0.0.5|443|abababababababababababababababababababababababababababababababab"), ("alice", "10.0.0.5", "443", "abababababababababababababababababababababababababababababababab"))

    def test_an_empty_key_is_no_key(self):
        self.assertEqual(split("alice|10.0.0.5|443|"), ("alice", "10.0.0.5", "443", ""))

    def test_only_a_key_of_64_hex_digits_counts(self):
        self.assertEqual(split("alice|10.0.0.5|443|ABABABABABABABABABABABABABABABABABABABABABABABABABABABABABABABAB")[3], "")
        self.assertEqual(split("alice|10.0.0.5|443|abababababababababababababababababababababababababababababababa")[3], "")


def is_trusted(key, lines):
    """Runs start.sh's own is_trusted function against a list of trusted digests."""
    text = SCRIPT.read_text()
    function = text[text.index("is_trusted() {"):]
    function = function[:function.index("\n}\n") + 3]
    with tempfile.NamedTemporaryFile("w", delete=False) as handle:
        handle.write("".join(line + "\n" for line in lines))
    code = function + '\nis_trusted && echo yes || echo no'
    env = {"PATH": "/usr/bin:/bin", "WEB_DEVICE": key, "TRUSTED_DEVICES": handle.name}
    try:
        return subprocess.run(["sh", "-c", code], env=env, capture_output=True, text=True, check=True).stdout.strip() == "yes"
    finally:
        os.unlink(handle.name)


class TrustedDevice(unittest.TestCase):
    def test_a_listed_digest_is_trusted_and_nothing_else(self):
        digest = hashlib.sha256("abababababababababababababababababababababababababababababababab".encode()).hexdigest()
        self.assertTrue(is_trusted("abababababababababababababababababababababababababababababababab", [digest + "\tPhone\t2026-12-21"]))
        self.assertFalse(is_trusted("cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd", [digest + "\tPhone\t2026-12-21"]))
        self.assertFalse(is_trusted("", [digest + "\tPhone\t2026-12-21"]))
        self.assertFalse(is_trusted("abababababababababababababababababababababababababababababababab", []))


if __name__ == "__main__":
    unittest.main()
