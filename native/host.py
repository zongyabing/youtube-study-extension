"""Chrome native host: one public YouTube ID per connection, no web listener."""
import sys,os,struct,json,re,tempfile,subprocess,math
from pathlib import Path
ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT/'deps'))
os.environ['PATH']='/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin'
os.umask(0o077)
ORIGIN='chrome-extension://gapknbmebkgjlmpddhpbgjdblpjmeplg/'
def send(**data):
 raw=json.dumps(data,ensure_ascii=False,allow_nan=False).encode()
 sys.stdout.buffer.write(struct.pack('<I',len(raw))+raw)
 sys.stdout.buffer.flush()
def fetch(vid,folder):
 url='https://www.youtube.com/watch?v='+vid
 for fmt in ['139/140/251','233/234/bestaudio']:
  out=folder/('source'+fmt[:3]+'.media')
  args=['/opt/homebrew/bin/yt-dlp','--ignore-config','--no-playlist','--no-cache-dir','--no-progress','--no-part','--abort-on-unavailable-fragments','--retries','1','--fragment-retries','2','--socket-timeout','18','--match-filter','!is_live','--js-runtimes','node','-N','5','-f',fmt,'-o',str(out),url]
  if subprocess.run(args,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=1200).returncode==0 and out.is_file():return out
 raise ValueError('无法获取公开音轨，可能需要登录或视频受限。')
def transcribe(src,folder,offset):
 import numpy as np
 from pywhispercpp.model import Model
 pcm=folder/'mono.raw'
 subprocess.run(['/opt/homebrew/bin/ffmpeg','-nostdin','-loglevel','error','-i',str(src),'-vn','-ar','16000','-ac','1','-f','s16le',str(pcm)],check=True,timeout=300)
 samples=np.memmap(pcm,dtype='<i2',mode='r')
 total=len(samples)/16000
 model=Model(str(ROOT/'small.bin'),n_threads=5,print_progress=False,print_realtime=False,print_timestamps=False,context_params={'use_gpu':False},translate=False)
 def audio(start,end):return samples[round(start*16000):round(end*16000)].astype('f')/32768
 # Place chunk boundaries near quiet points, and start near playback.
 cuts=[0]
 while total-cuts[-1]>75:
  lo=cuts[-1]+55
  v=audio(lo,lo+10).reshape(-1,3200)
  cuts.append(round(lo+int(np.mean(v*v,axis=1).argmin())*.2+.1,2))
 cuts.append(total)
 blocks=list(zip(cuts,cuts[1:]))
 start=next((i for i,(a,b) in enumerate(blocks) if a<=offset<b),0)
 lang=None
 for i,(a,b) in enumerate(blocks[start:]+blocks[:start]):
  clip=audio(a,b)
  rows=[]
  if len(clip)>1600 and np.max(np.abs(clip))>.007:
   if not lang:
    lang=model.auto_detect_language(clip,n_threads=5)[0][0]
   segments=model.transcribe(clip,language=lang,translate=False,no_context=True,temperature=0.0)
   for s in segments:
    text=s.text.strip()
    time=round(a+s.t0/100,3)
    end=round(min(b,a+s.t1/100)*1000)
    if not text or time*1000>=end or re.fullmatch(r'[\[(].*[\])]',text):continue
    if len(rows)>=2 and rows[-1]['text']==rows[-2]['text']==text:continue
    rows.append(dict(time=time,endMs=end,text=text))
  send(kind='part',language=lang,rows=rows,progress=round(100*(i+1)/len(blocks)))
def main():
 if len(sys.argv)<2 or sys.argv[1]!=ORIGIN:return
 size=struct.unpack('<I',sys.stdin.buffer.read(4))[0]
 if not 1<=size<=512:return
 msg=json.loads(sys.stdin.buffer.read(size))
 vid=msg.get('videoId','')
 if not re.fullmatch(r'[A-Za-z0-9_-]{11}',vid):return
 offset=float(msg.get('time',0))
 if not math.isfinite(offset):return
 if msg.get('mode')=='speakers':
  sys.path[:0]=[str(ROOT),str(ROOT/'voice_deps')]
  from voice_host import serve
  return serve(vid,send)
 cached=ROOT/'prepared'/f'{vid}.json'
 if cached.is_file():
  result=json.loads(cached.read_text())
  send(kind='part',language=result['language'],rows=result['rows'],progress=100)
  send(kind='done')
  return
 with tempfile.TemporaryDirectory(prefix='study-speech-') as folder:
  send(kind='fetch')
  src=fetch(vid,Path(folder))
  send(kind='recognizing')
  transcribe(src,Path(folder),offset)
 send(kind='done')
if __name__=='__main__':
 try:main()
 except BrokenPipeError:pass
 except Exception as e:send(kind='error',message='无法取得音轨或完成本机转写，请检查网络和本机模型。')
