from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import socket,json,time,threading,logging
from collections import OrderedDict
from logging.handlers import RotatingFileHandler
import html,argparse,importlib.util,sys,webbrowser
from urllib.request import urlopen
ROOT=Path(__file__).resolve().parent.parent
PATCHES=ROOT/'Patches'

LAST_PATCH=PATCHES/'User'/'.last-patch'

def active_key():
    return folder.relative_to(PATCHES).as_posix()

def remember_patch():
    try:
        LAST_PATCH.write_text(active_key(),encoding='utf8')
    except OSError:
        log.warning('Could not save patch selection')

def discover():
    patches={}
    for section in ('Factory','User'):
        base=PATCHES/section
        if not base.is_dir():
            continue
        for folder in sorted(base.iterdir()):
            if folder.is_dir() and (folder/'index.html').is_file():
                patches[f'{section}/{folder.name}']=folder
    return patches

def load_reader(folder):
    adapter=folder/'patch.py'
    if not adapter.is_file():
        return default_reader
    spec=importlib.util.spec_from_file_location('active_patch',adapter,submodule_search_locations=[str(folder)])
    module=importlib.util.module_from_spec(spec)
    sys.modules[spec.name]=module
    spec.loader.exec_module(module)
    return module.read

def default_reader(call,transport_state):
    song=call('get_session_info')
    commands=[dict(type='get_track_meters',params={'track_index':i}) for i in range(song['track_count'])]
    tracks=[row['result'] for row in call('batch',commands=commands)['results']] if commands else []
    return transport_state(song,tracks,list(range(len(tracks))))

def transport_state(song,tracks,order):
    return dict(channels=[i+1 for i in order],names=[t['track'] for t in tracks],
        levels=[max(t['left'] or 0,t['right'] or 0) for t in tracks],
        numerator=song.get('signature_numerator',4),denominator=song.get('signature_denominator',4),
        beat=song['current_song_time'],tempo=song['tempo'],playing=song['is_playing'],
        songLength=song['song_length'],loop=song['loop'],start=song['loop_start'],length=song['loop_length'],
        end=song['loop_start']+song['loop_length'] if song['loop'] else song['song_length'],
        record=song['record_mode'],stamp=time.monotonic())

HOST='127.0.0.1'
PORT=17845
ORIGIN=f'http://{HOST}:{PORT}'
state={}
last=0
mutex=threading.Lock()
conn=None
def call(command,**args):
    global conn
    if conn is None:
        conn=socket.create_connection((HOST,9877),1.2)
        conn.settimeout(2)
    conn.sendall(json.dumps(dict(type=command,params=args)).encode())
    data=b''
    while True:
        chunk=conn.recv(65536)
        if not chunk:raise ConnectionError()
        data+=chunk
        try:response=json.loads(data);break
        except ValueError:continue
    if response.get('status')=='error':raise ValueError(response.get('message'))
    return response['result']

def read():
    global state
    updated=reader(call,transport_state)
    if updated is not None:
        state=updated

# Use a slower cadence than meters, with the same locked Live connection.
locator_cache=[]
next_locator_read=0
def poll_locators():
    global locator_cache,next_locator_read
    now=time.monotonic()
    if now<next_locator_read:return
    try:
        rows=call('get_locators')['locators']
        locator_cache=sorted((dict(time=float(row['time']),name=str(row['name']))
                              for row in rows),key=lambda row:row['time'])
        next_locator_read=now+1
    except (KeyError,ValueError,TypeError):
        # Older control surfaces may only expose transport and meters.
        locator_cache=[]
        next_locator_read=now+8

def poll():
    global state,conn
    while True:
        if time.monotonic()-last>2:
            if conn:conn.close();conn=None
            time.sleep(.25);continue
        try:
            with mutex:
                poll_locators()
                read()
            time.sleep(.044 if state.get('playing') else .21)
        except Exception:
            if conn:conn.close()
            conn=None;state={}
            time.sleep(.65)
def record_pass(handle):
    # Open loopback first so the first transient is already buffered when Live starts.
    with mutex:
        read()
        if state.get('record',True):raise ValueError('Check Live Set and recording status')
        begin=state['start'] if state['loop'] else 0.
        end=state['end']
        if end<=begin:raise ValueError('No playable range')
        launch=not state['playing']
        key=handle('start','',b'')['key']
        try:
            if launch:call('start_playback')
            call('set_current_song_time',time=begin)
            onset=time.monotonic()
            for _ in range(5):
                read()
                if state.get('record',True):raise ValueError('Live Set changed during startup')
                if state['playing'] and begin<=state['beat']<end and state['beat']>begin:
                    break
                time.sleep(.045)
            else:raise ValueError('Live playhead did not advance')
            # Align the video clock and recorded samples to the same Live beat.
            offset=(state['beat']-begin)*60/state['tempo']
            if offset>time.monotonic()-onset+1:raise ValueError('Live did not return to the start')
            anchor=state['stamp']-offset
            handle('align',key,anchor)
            return dict(key=key,begin=begin,end=end,launch=launch,elapsed=time.monotonic()-anchor,
                        transport=dict(state,age=time.monotonic()-state['stamp']))
        except Exception:
            handle('cancel',key,b'')
            if launch and not state.get('record',True):call('stop_playback')
            raise

capture_lock=threading.Lock()
responses=OrderedDict()
log=logging.getLogger('capture')

def capture_request(handle,op,key,body,request_id):
    # Retrying a dropped HTTP response must never append the same frames twice.
    cache_key=(op,key,request_id)
    with capture_lock:
        if request_id and cache_key in responses:return responses[cache_key]
        try:
            result=record_pass(handle) if op=='pass' else handle(op,key,body)
            if op!='chunk' or body:log.info('%s ok (%d bytes)',op,len(body))
        except Exception as e:
            log.exception('%s failed',op)
            result={'error':str(e)}
        if request_id:
            responses[cache_key]=result
            if len(responses)>16:responses.popitem(last=False)
        return result

def marker_loop(op,beat):
    if op=='loop_off':
        call('set_loop',start=state['start'],length=state['length'],enabled=False)
        return
    # Re-read the boundaries so a moved/deleted locator cannot loop the wrong phrase.
    times=sorted(set(float(c['time']) for c in call('get_locators')['locators']))
    target=beat
    if op=='loop_jump':
        beat=max(t for t in times if t<=target)
    if beat not in times or beat==times[-1] or beat<0:raise ValueError('No marker pair')
    end=times[times.index(beat)+1]
    if not beat<end<=state['songLength']:raise ValueError('Invalid marker range')
    # The Live script writes start before length. Shorten at the old position
    # before moving a wide brace past the end of the arrangement.
    short=beat+state['length']>state['songLength']
    if short:
        call('set_loop',start=state['start'],length=min(state['length'],end-beat),enabled=state['loop'])
    try:
        call('set_loop',start=beat,length=end-beat,enabled=True)
    except Exception:
        if short:call('set_loop',start=state['start'],length=state['length'],enabled=state['loop'])
        raise
    if op=='loop_jump' or not beat<=state['beat']<end:
        call('set_current_song_time',time=target)

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def send(self,value=None,json_data=False):
        data=value if value else json.dumps(dict(state,locators=locator_cache if state else [],activePatch=active_key(),age=time.monotonic()-state.get('stamp',time.monotonic()))).encode()
        self.send_response(200)
        self.send_header('Content-Type','text/html; charset=utf-8' if value and not json_data else 'application/json')
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Frame-Options','DENY')
        self.send_header('Content-Length',str(len(data)))
        self.end_headers();self.wfile.write(data)
    def do_GET(self):
        global last
        if 'http://'+self.headers['Host']!=ORIGIN:return self.send_error(403)
        if self.path=='/active-patch':return self.send(active_key().encode('utf8'))
        if self.path=='/patches':
            return self.send(json.dumps(list(discover())).encode(),json_data=True)
        if self.path=='/':
            current=folder
            key=html.escape(current.relative_to(PATCHES).as_posix(),quote=True)
            page=(current/'index.html').read_bytes()
            meta=f'<meta name="active-patch" content="{key}">'.encode('utf8')
            return self.send(page.replace(b'<title>',meta+b'<title>',1))
        if self.path!='/state':return self.send_error(404)
        last=time.monotonic()
        self.send()
    def do_POST(self):
        global reader,folder,state
        if self.path=='/patches':
            if self.headers['Origin']!=ORIGIN or 'http://'+self.headers['Host']!=ORIGIN or self.headers['Content-Type']!='application/json':
                return self.send_error(403)
            try:
                length=int(self.headers['Content-Length'])
                if not 0<length<=2048:raise ValueError()
                selected=discover()[json.loads(self.rfile.read(length))['patch']]
            except (ValueError,TypeError,KeyError):
                return self.send_error(400)
            with capture_lock,mutex:
                if getattr(sys.modules.get('recorder'),'active',None) is not None:
                    return self.send_error(409)
                if selected!=folder:
                    try:
                        next_reader=load_reader(selected)
                    except Exception:
                        log.exception('Patch load failed')
                        return self.send_error(500)
                    reader,folder,state=next_reader,selected,{}
                    remember_patch()
            return self.send(b'{}',json_data=True)
        if self.path.startswith('/capture/'):
            if self.headers['Origin']!=ORIGIN or 'http://'+self.headers['Host']!=ORIGIN or self.headers['Content-Type']!='application/octet-stream':
                return self.send_error(403)
            try:
                from recorder import handle
                n=int(self.headers['Content-Length'])
                if not 0<=n<=32000000:return self.send_error(413)
                op=self.path[9:]
                body=self.rfile.read(n)
                if len(body)!=n:raise ValueError('Incomplete upload')
                result=capture_request(handle,op,self.headers.get('X-Take',''),body,self.headers.get('X-Request',''))
            except Exception as e:
                result={'error':str(e)}
            data=json.dumps(result).encode()
            self.send_response(200)
            self.send_header('Content-Type','application/json')
            self.send_header('Content-Length',str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        if self.path!='/transport' or self.headers['Origin']!=ORIGIN or 'http://'+self.headers['Host']!=ORIGIN or self.headers['Content-Type']!='application/json':return self.send_error(403)
        try:
            n=int(self.headers['Content-Length'])
            if not 0<n<160:raise ValueError()
            d=json.loads(self.rfile.read(n))
            with mutex:
                read()
                if state.get('record',True):return self.send_error(409)
                if d['op'] in ('loop_on','loop_jump','loop_off'):
                    if getattr(sys.modules.get('recorder'),'active',None) is not None:return self.send_error(409)
                    marker_loop(d['op'],d.get('beat'))
                elif d['op']=='seek' and 0<=d['beat']<=state['songLength']:call('set_current_song_time',time=d['beat'])
                elif d['op']=='play' and not state['playing']:
                    pos=state['beat']
                    call('start_playback')
                    call('set_current_song_time',time=pos if pos<state['end'] else state['start'])
                elif d['op']=='pause' and state['playing']:call('stop_playback')
                else:return self.send_error(409)
                read()
            self.send()
        except Exception:self.send_error(409)
if __name__=='__main__':
    (PATCHES/'User').mkdir(parents=True,exist_ok=True)
    patches=discover()
    parser=argparse.ArgumentParser(description='SonomikaLive')
    parser.add_argument('--patch',help='Factory/Name, User/Name or a unique patch name')
    parser.add_argument('--list',action='store_true')
    parser.add_argument('--open',action='store_true')
    args=parser.parse_args()
    if args.list:
        print(*patches,sep='\n')
        sys.exit()
    if not patches:
        parser.error('No patch found in Patches/Factory or Patches/User')
    if args.patch and args.patch not in patches:
        matches=[key for key,path in patches.items() if path.name==args.patch]
        if len(matches)!=1:
            parser.error('Use a complete patch name from --list')
        args.patch=matches[0]
    if args.open:
        try:
            with urlopen(ORIGIN+'/active-patch',timeout=1) as reply:
                running=reply.read(1024).decode('utf8')
        except OSError:
            running=None
        if running in patches:
            if args.patch and args.patch!=running:
                parser.error('Close the running app before switching patches')
            webbrowser.open(ORIGIN)
            sys.exit()
    try:
        previous=LAST_PATCH.read_text(encoding='utf8')
    except (OSError,UnicodeError):
        previous=None
    folder=patches.get(args.patch or previous,next(iter(patches.values())))
    reader=load_reader(folder)
    handler=RotatingFileHandler(Path(__file__).with_name('capture.log'),maxBytes=250000,backupCount=1,encoding='utf8')
    handler.setFormatter(logging.Formatter('%(asctime)s %(message)s'))
    log.addHandler(handler)
    log.setLevel(logging.INFO)
    ThreadingHTTPServer.allow_reuse_address=False
    server=ThreadingHTTPServer((HOST,PORT),Handler)
    threading.Thread(target=poll,daemon=True).start()
    print(f'SonomikaLive / {folder.name} / {ORIGIN}',flush=True)
    remember_patch()
    if args.open:webbrowser.open(ORIGIN)
    server.serve_forever()
