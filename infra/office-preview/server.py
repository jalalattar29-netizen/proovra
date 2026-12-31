"""One local, bounded conversion at a time. No HTTP, storage or credentials."""
import base64, hashlib, json, os, signal, socket, struct, subprocess, sys
from pathlib import Path

FORMATS = {"docx", "xlsx", "pptx", "odt", "ods", "odp"}
def handle(conn):
    conn.settimeout(10)
    with conn.makefile("rb") as stream:
        fmt = stream.read(4).decode("ascii").strip()
        length = struct.unpack(">I", stream.read(4))[0]
        if fmt not in FORMATS or not 0 < length <= 16777216:
            return
        data = stream.read(length)
        if len(data) != length:
            return
        proc = subprocess.Popen([sys.executable, "-B", str(Path(__file__).with_name("render.py")), fmt],
            start_new_session=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL)
        try:
            raw, _ = proc.communicate(data, timeout=58)
        finally:
            try: os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError: pass
            proc.wait()
        if proc.returncode or len(raw)>22000000:
            return
        result=json.loads(raw)
        digest=hashlib.sha256(data).digest()
        if result["sha256"] != digest.hex():
            return
        pdf=base64.b64decode(result["pdf"],validate=True)
        if pdf.startswith(b"%PDF-") and len(pdf)<=16000000:
            conn.sendall(digest+pdf)

def serve(path):
    Path(path).unlink(missing_ok=True)
    with socket.socket(socket.AF_UNIX) as server:
        server.bind(path)
        # The named volume is mounted only by the API and this container.
        os.chmod(path,0o666)
        server.listen(1)
        while True:
            conn,_=server.accept()
            with conn:
                try: handle(conn)
                except Exception: pass

if __name__=="__main__":
    serve("/ipc/office.sock")
