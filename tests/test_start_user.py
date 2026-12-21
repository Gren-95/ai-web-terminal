"""host/start.sh: the login name from the auth proxy, with the visitor's address and port the
proxy may add ("name|address|port"). The lines that split it are taken from start.sh itself and
run with sh, so the test follows the script."""
import pathlib
import subprocess
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parent.parent / "host" / "start.sh"


def split_block():
    lines = SCRIPT.read_text().splitlines()
    start = next(i for i, line in enumerate(lines) if line.startswith('WEB_USER="${TTYD_USER'))
    end = next(i for i in range(start, len(lines)) if lines[i].strip() == "esac")
    return "\n".join(lines[start:end + 1])


def split(value):
    code = split_block() + '\nprintf "%s\\n%s\\n%s" "$WEB_USER" "$WEB_ADDRESS" "$WEB_PORT"'
    env = {"PATH": "/usr/bin:/bin"} | ({} if value is None else {"TTYD_USER": value})
    out = subprocess.run(["sh", "-c", code], env=env, capture_output=True, text=True, check=True).stdout
    return tuple(out.split("\n"))


class SplitUser(unittest.TestCase):
    def test_a_plain_name_stays_as_it_is(self):
        self.assertEqual(split("alice"), ("alice", "", ""))

    def test_no_header_is_unknown(self):
        self.assertEqual(split(None), ("unknown", "", ""))

    def test_name_address_and_port(self):
        self.assertEqual(split("alice|192.168.1.20|51234"), ("alice", "192.168.1.20", "51234"))

    def test_an_ipv6_address(self):
        self.assertEqual(split("alice|2001:db8::1|443"), ("alice", "2001:db8::1", "443"))

    def test_only_characters_of_an_address_and_a_port_are_kept(self):
        user, address, port = split("alice|1.2.3.4;rm -rf /|12a34$(id)")
        self.assertEqual((user, address, port), ("alice", "1.2.3.4f", "1234"))

    def test_a_name_with_a_bar_keeps_the_rest_as_the_name(self):
        self.assertEqual(split("a|b|10.0.0.1|80"), ("a|b", "10.0.0.1", "80"))


if __name__ == "__main__":
    unittest.main()
