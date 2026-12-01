"""Who is a person, and downloads that reach only the internet: python3 -I tests/hostia/services_test.py"""
# Links, the plan judge and „píše…“ moved to weft-api: server/links/links.test.ts, server/when/when.test.ts,
# server/typing/typing.test.ts; the calendar and the feed too (server/calendar/calendar.test.ts, server/feed/feed.test.ts; their own
# people: tests/hostia/calendar.ts, tests/hostia/feed.ts). The Python twins checked here go with the last Python services (phase 7).
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harness import ok, done

# ---- who is a person, and their folders (no server needed)
import tempfile
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "server", "common"))
import weft_users, public_net
d = tempfile.mkdtemp()
with open(os.path.join(d, "a.yaml"), "w") as f:
    f.write("id: a\nsender_localpart: abot\nnamespaces:\n  users:\n  - exclusive: true\n    regex: '@ab_.*:x\\.test'\n")
u = weft_users.Users("http://unused", "@owner:x.test", appservice_dir=d)
ok("people: exclusive written before regex still owns its puppets", not u.human("@ab_1:x.test") and not u.human("@abot:x.test") and u.human("@ann:x.test"))
for name, text in (("broken.yaml", "id: [unclosed"), ("list.yaml", "- a\n- b\n"), ("odd.yaml", "namespaces:\n  users: ['@x_.*']\n")):
    with open(os.path.join(d, name), "w") as f: f.write(text)
with open(os.path.join(d, "latin.yaml"), "wb") as f: f.write(b"id: \xff\xfe\n")
ok("people: a file that is no registration is skipped, the others still count", not u.human("@ab_2:x.test") and u.human("@ann2:x.test"))
ok("people: any localpart the homeserver registers is a person", u.human("@.alice:x.test") and u.human("@alice+qa:x.test"))
base = tempfile.mkdtemp()
folders = {weft_users.home(base, f"@{lp}:x.test", "@owner:x.test") for lp in (".alice", "alice+qa", "..", "alice")}
ok("people: every localpart has its own folder inside users/", len(folders) == 4 and all(os.path.dirname(f) == os.path.join(base, "users") for f in folders), folders)

# ---- downloads reach only the internet, also when a name changes its answer between check and connection
import socket
real = socket.getaddrinfo
answers = iter([[(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.215.14", 443))], [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", 443))]])
socket.getaddrinfo = lambda *a, **k: next(answers)
try:
    try: public_net.opener().open("https://rebind.example/cal.ics", timeout=5); refused = False  # checked public, then asus at the connection
    except ValueError: refused = True
    except Exception as e: refused = "not on the internet" in str(e)  # urllib wraps it
finally:
    socket.getaddrinfo = real
ok("downloads: a name that turns into asus's own address is refused at the connection", refused is True)
tried = []
class FakeSocket:
    def __init__(self, family=None, *a):
        if family == socket.AF_INET6: raise OSError(97, "Address family not supported")
    def settimeout(self, t): pass
    def close(self): pass
    def connect(self, addr):
        tried.append(addr[0])
        if addr[0] == "93.184.215.14": raise OSError("unreachable")
two = [(socket.AF_INET6, socket.SOCK_STREAM, 6, "", ("2606:2800:21f:cb07:6820:80da:af6b:8b2c", 443, 0, 0)), (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.215.14", 443)), (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.215.15", 443))]
real_socket, socket.getaddrinfo, socket.socket = socket.socket, lambda *a, **k: two, FakeSocket
try: got = public_net.public_socket("two.example", 443, 2)
finally: socket.getaddrinfo, socket.socket = real, real_socket
ok("downloads: when one checked address does not answer, the next one is tried", isinstance(got, FakeSocket) and tried == ["93.184.215.14", "93.184.215.15"], tried)
done()
