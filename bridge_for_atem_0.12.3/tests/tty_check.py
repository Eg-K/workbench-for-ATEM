# Checks how Bridge for ATEM quits in a real terminal (a pseudo-terminal).
# python3 tty_check.py <bridge folder> <scenario>
#   closed  — Ctrl+D with the connection closed
#   open    — 1 (connect), then Ctrl+D
#   ctrlc   — Ctrl+C with the connection closed
#   watch   — 8 (watching), Ctrl+D while waiting for Enter
import os, pty, sys, time, select
d, case = sys.argv[1], sys.argv[2]
pid, fd = pty.fork()
if pid == 0:
    os.chdir(d)
    os.execvp('node', ['node', 'bridge.js', '--demo'])
buf = b''
def read_until(token, t=15):
    global buf
    end = time.time() + t
    while time.time() < end:
        r, _, _ = select.select([fd], [], [], 0.2)
        if r:
            try: chunk = os.read(fd, 4096)
            except OSError: return False
            if not chunk: return False
            buf += chunk
            if token.encode() in buf: return True
    return False
def drain(t=8):
    global buf
    end = time.time() + t
    while time.time() < end:
        r, _, _ = select.select([fd], [], [], 0.2)
        if r:
            try: chunk = os.read(fd, 4096)
            except OSError: break
            if not chunk: break
            buf += chunk
assert read_until('Choice:'), 'no menu'
if case == 'open':
    buf = b''; os.write(fd, b'1\r'); assert read_until('Choice:'), 'no menu after connecting'
if case == 'watch':
    buf = b''; os.write(fd, b'8\r'); assert read_until('Enter'), 'no watching'; time.sleep(0.5)
buf = b''
time.sleep(0.3)
os.write(fd, b'\x03' if case == 'ctrlc' else b'\x04')
drain()
_, status = os.waitpid(pid, 0)
out = buf.decode('utf8', 'replace')
code = os.waitstatus_to_exitcode(status)
bad = 'ERR_USE_AFTER_CLOSE' in out or 'Error' in out
print(f'{case}: exit code {code}', 'ERROR' if bad or code != 0 else 'ok')
if bad or code != 0 or os.environ.get("SHOW"): print(out[-700:])
