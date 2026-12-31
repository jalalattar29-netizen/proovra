import os,sys,subprocess,pathlib,time,socket,struct,hashlib
root=pathlib.Path(sys.argv[1])
sock=sys.argv[2]
def preview(data,fmt):
    with socket.socket(socket.AF_UNIX) as s:
        s.settimeout(75)
        s.connect(sock)
        s.sendall(fmt.encode().ljust(4)+struct.pack(">I",len(data))+data)
        return s.makefile('rb').read()
assert sorted(p.suffix for p in root.iterdir()) == ['.docx','.pptx','.xlsx']
for path in sorted(root.glob('*')):
    data=path.read_bytes()
    out=preview(data,path.suffix[1:])
    assert out[:32]==hashlib.sha256(data).digest() and out[32:37]==b'%PDF-'
    text=subprocess.check_output(['pdftotext','-','-'],input=out[32:]).decode()
    assert ('Grüße' if path.suffix=='.docx' else 'Hallo') in text
    if path.suffix=='.xlsx': assert '19' in text
    print(path.name,'PDF and text OK',flush=True)
assert not preview(b'invalid','docx')
print('Malformed input refused')
