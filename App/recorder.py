import sys,time,secrets,threading,tempfile,subprocess,shutil,os,json
from pathlib import Path
from array import array
import imageio_ffmpeg
BASE=Path(__file__).resolve().parent
sys.path.insert(0,str(BASE/'vendor'))
import pyaudiowpatch as pa

ROOT=BASE.parent/'Recordings'
lock=threading.Lock()
active=None
class Take:
    def __init__(self):
        self.key=secrets.token_hex(16)
        self.dir=Path(tempfile.mkdtemp(prefix='Interlock-'))
        self.audio=self.dir/'audio.pcm'
        self.pipe=None
        self.peak=0
        self.frames=0
        self.first=None
        self.done=threading.Event()
        self.ready=threading.Event()
        self.fail=''
        self.last=time.monotonic()
        self.thread=threading.Thread(target=self.capture,daemon=True)
        self.thread.start()

    def capture(self):
        try:
            with pa.PyAudio() as api,self.audio.open('wb') as out:
                d=api.get_default_wasapi_loopback()
                self.rate=int(d['defaultSampleRate'])
                self.channels=d['maxInputChannels']
                def write(data,count,info,status):
                    if self.done.is_set():return (None,pa.paComplete)
                    if self.first is None:self.first=time.monotonic()-count/self.rate
                    out.write(data)
                    self.frames+=count
                    self.peak=max(self.peak,max(array('h',data),default=0))
                    return (None,pa.paContinue)
                with api.open(input=True,input_device_index=d['index'],channels=self.channels,rate=self.rate,format=pa.paInt16,frames_per_buffer=960,stream_callback=write):
                    self.ready.set()
                    while not self.done.wait(.2):
                        if time.monotonic()-self.last>15:
                            self.fail='Video feed interrupted'
                            break
        except Exception:
            self.fail='Windows output unavailable'
        finally:
            self.ready.set()
            if self.fail:
                with lock:
                    global active
                    if active is self:active=None
                shutil.rmtree(self.dir,ignore_errors=True)

    def render(self,elapsed,offset_ms=0):
        # Keep the audio tail when advancing loopback to match the first visual frame.
        offset=max(-250,min(250,offset_ms))/1000
        if offset<0:self.done.wait(min(.25,max(0,self.start+elapsed-offset-time.monotonic())))
        self.done.set()
        self.thread.join(4)
        if self.fail or self.thread.is_alive():raise ValueError(self.fail or 'Audio input busy')
        length=max(.1,min(elapsed,time.monotonic()-self.start+.1))
        ROOT.mkdir(exist_ok=True)
        self.target=ROOT/(time.strftime('Sonomika-%Y%m%d-%H%M%S-')+self.key[:4]+'.mp4')
        self.partial=self.dir/'export.mp4'
        exe=imageio_ffmpeg.get_ffmpeg_exe()
        flags=getattr(subprocess,'CREATE_NO_WINDOW',0)
        nv=['-c:v','h264_nvenc','-preset','p5','-rc','vbr','-cq','15','-b:v','0']
        check=subprocess.run([exe,'-v','error','-f','lavfi','-i','color=size=1920x1080:rate=60','-frames:v','1',*nv,'-f','null','-'],capture_output=True,creationflags=flags)
        codec=nv if check.returncode==0 else ['-c:v','libx264','-preset','fast','-threads','6','-crf','14']
        args=[exe,'-nostdin','-v','error','-f','image2pipe','-framerate','60','-vcodec','mjpeg','-i','pipe:0']
        if self.frames:
            args+=['-itsoffset',str(self.first-self.start+offset),'-f','s16le','-ar',str(self.rate),'-ac',str(self.channels),'-i',str(self.audio)]
        else:args+=['-f','lavfi','-i','anullsrc=r=48000:cl=stereo']
        args+=['-map','0:v:0','-map','1:a:0','-af','aresample=async=1:first_pts=0,apad','-t',str(length),*codec,'-g','120','-vf','scale=in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-c:a','aac','-ar','48000','-ac','2','-b:a','320k','-movflags','+faststart',str(self.partial)]
        with (self.dir/'error.log').open('wb') as err:
            self.pipe=subprocess.Popen(args,stdin=subprocess.PIPE,stderr=err,creationflags=flags)
        threading.Thread(target=self.watch,daemon=True).start()
        return {}

    def watch(self):
        global active
        while self.pipe.poll() is None:
            time.sleep(5)
            with lock:
                if active is not self:return
                if time.monotonic()-self.last>90:
                    active=None
                    self.pipe.kill()
                    self.pipe.wait()
                    shutil.rmtree(self.dir,ignore_errors=True)
                    return

    def finish(self):
        self.pipe.stdin.close()
        if self.pipe.wait()!=0:raise ValueError('Encoding failed. See '+str(self.dir))
        shutil.move(str(self.partial),self.target)
        shutil.rmtree(self.dir,ignore_errors=True)
        return dict(file=self.target.name,silent=self.peak<16)

def handle(op,key,data):
    global active
    if op=='folder':
        ROOT.mkdir(exist_ok=True)
        os.startfile(ROOT)
        return {}
    with lock:
        if op=='start':
            if active:raise ValueError('Recording already running')
            active=Take()
            t=active
            if not t.ready.wait(5) or t.fail:
                t.done.set();active=None
                raise ValueError(t.fail or 'Audio startup timeout')
            t.start=t.last=time.monotonic()
            return dict(key=t.key)
        t=active
        if not t or not secrets.compare_digest(t.key,key):raise ValueError('Recording disconnected')
        t.last=time.monotonic()
        if op=='align' and isinstance(data,float) and not t.pipe:
            t.start=max(t.start,min(t.last,data))
            return {}
        if op=='render' and not t.pipe:
            if data.startswith(b'{'):
                settings=json.loads(data)
                return t.render(float(settings['duration']),int(settings['offsetMs']))
            return t.render(float(data))
        if op=='chunk':
            if data:
                if not t.pipe:raise ValueError('Render not initialized')
                t.pipe.stdin.write(data)
            return dict(silent=t.peak<16)
        if op=='stop' and not t.pipe:raise ValueError('Missing rendered video')
        if op not in ('stop','cancel'):raise ValueError('Invalid recording command')
        active=None
        t.done.set()
    if op=='cancel':
        if t.pipe:
            t.pipe.kill();t.pipe.wait()
        t.thread.join(3)
        shutil.rmtree(t.dir,ignore_errors=True)
        return {}
    return t.finish()
