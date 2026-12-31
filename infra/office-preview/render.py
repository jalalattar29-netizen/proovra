import os,sys,subprocess,tempfile,pathlib,base64,json,hashlib,zipfile
P=pathlib.Path
def require(test):
 if not test: raise ValueError()
def render(data,ext):
 require(ext in 'docx xlsx pptx odt ods odp doc xls ppt'.split() and 0<len(data)<=16777216)
 with tempfile.TemporaryDirectory() as folder:
  root=P(folder)
  src=root/('input.'+ext)
  src.write_bytes(data)
  if ext in ['doc','xls','ppt']:
   require(data.startswith(bytes.fromhex('d0cf11e0a1b11ae1')))
  else:
   with zipfile.ZipFile(src) as z:
    require(len(z.infolist())<=2048 and sum(i.file_size for i in z.infolist())<=64000000)
    require(not any(i.flag_bits&1 or 'vbaproject' in i.filename.lower() for i in z.infolist()))
    require({'docx':'word/document.xml','xlsx':'xl/workbook.xml','pptx':'ppt/presentation.xml'}.get(ext,'content.xml') in z.namelist())
  profile=root/'profile'
  (profile/'user').mkdir(parents=True)
  (profile/'user/registrymodifications.xcu').write_text('<oor:items xmlns:oor="http://openoffice.org/2001/registry"><item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item></oor:items>')
  def run(*cmd):
   return subprocess.run(cmd,cwd=root,stdin=subprocess.DEVNULL,stderr=subprocess.DEVNULL,stdout=subprocess.PIPE,timeout=40,check=True).stdout
  run('soffice','-env:UserInstallation='+profile.as_uri(),'--headless','--norestore','--convert-to','pdf','--outdir',str(root),str(src))
  pdf=root/'input.pdf'
  require(pdf.is_file() and not pdf.is_symlink() and pdf.stat().st_size<=16000000)
  count=int(next(line.split(':')[1] for line in run('pdfinfo',str(pdf)).decode().splitlines() if line.startswith('Pages:')))
  require(1<=count<=400)
  require(src.read_bytes()==data)
  raw=pdf.read_bytes()
  require(raw.startswith(b'%PDF-'))
  probe=False
  if len(sys.argv)>2 and sys.argv[2]=='demo':
   probe=any(word in run_text for run_text in [run('pdftotext','-f','1','-l','1',str(pdf),'-')] for word in [b'Hallo',b'Gr\xc3\xbc\xc3\x9fe'])
  return dict(sha256=hashlib.sha256(data).hexdigest(),pdf=base64.b64encode(raw).decode(),count=count,probe=probe)
if __name__=='__main__':
 try: print(json.dumps(render(sys.stdin.buffer.read(16777217),sys.argv[1])))
 except Exception: sys.exit('Document preview unavailable')
