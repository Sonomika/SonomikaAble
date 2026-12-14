from pathlib import Path
from functools import lru_cache
import time
import json
from .moog import track_notes

# A private performance profile is optional. Factory installs use only meters.
def load_profile():
    path = Path(__file__).resolve().parents[2] / 'User' / 'Interlock.local.json'
    try:
        cfg = json.loads(path.read_text(encoding='utf-8-sig'))
        if not isinstance(cfg, dict):
            return None
        if not all(isinstance(cfg.get(k), str) and cfg[k] for k in ('set_path', 'kick_stem', 'perc_stem')):
            return None
        ids = cfg.get('midi_ids')
        if not isinstance(ids, list) or len(ids) != 2 or not all(type(i) is int for i in ids):
            return None
        cfg['set_path'] = Path(cfg['set_path'])
        return cfg
    except (OSError, ValueError):
        return None

profile = load_profile()
count=None
layout=None
order=[]
slot_ids=()
slot_scope=None
kick_windows=[]
kick_wave=[]
perc_windows=[]
perc_wave=[]
same_group=False
kick_group=None
kick_refresh=0
folded=False

@lru_cache(maxsize=4)
def drum_envelope(path,beats):
    # Match the 24 trace samples per beat.
    try:
        import numpy as np
        import soundfile as sf
        audio,_=sf.read(path,dtype='float32',always_2d=True)
        rms=np.array([np.sqrt(np.mean(block**2)) for block in np.array_split(audio,beats*24)])
        return np.rint(255*(rms/max(.001,rms.max()))**2).astype('uint8').tolist()
    except (ImportError,OSError,RuntimeError,ValueError):
        return []

def refresh_drums(clips,percussion):
    global kick_windows,kick_wave,kick_refresh,perc_windows,perc_wave
    known=[c for c in clips if Path(c.get('file_path') or '').stem.lower()==profile['kick_stem'].lower()]
    kick_windows=[[c['start_time'],c['end_time']] for c in known]
    kick_wave=drum_envelope(known[0]['file_path'],16) if known else []
    tops=[c for c in percussion if Path(c.get('file_path') or '').stem.lower()==profile['perc_stem'].lower()]
    perc_windows=[[c['start_time'],c['end_time']] for c in tops]
    perc_wave=drum_envelope(tops[0]['file_path'],8) if tops else []
    kick_refresh=time.monotonic()+1

def arrangement_clips(call,count):
    # Group tracks have meters but no clip lane. Keep Live's track indices intact.
    try:
        batch=call('batch',commands=[dict(type='get_arrangement_clips',params={'track_index':i}) for i in range(count)])
        return [item['result']['clips'] for item in batch['results']]
    except ValueError as exc:
        if 'have no arrangement clips' not in str(exc):raise
    clips=[None]*count
    for i in range(count):
        try:
            clips[i]=call('get_arrangement_clips',track_index=i)['clips']
        except ValueError as err:
            if 'have no arrangement clips' not in str(err):raise
    return clips

def read(call,transport_state):
    global count,layout,order,kick_group,folded,slot_ids,slot_scope,same_group
    if not profile:
        song=call('get_session_info')
        order_live=list(range(min(6,song['track_count'])))
        commands=[dict(type='get_track_meters',params={'track_index':i}) for i in order_live]
        rows=call('batch',commands=commands)['results'] if commands else []
        return transport_state(song,[row['result'] for row in rows],order_live)
    # A deleted track invalidates the entire batch, including its count query.
    for attempt in range(2):
        if count is None:
            count=call('get_session_info')['track_count']
        commands=[dict(type='get_session_info',params={})]+[dict(type='get_track_meters',params={'track_index':i}) for i in range(count)]
        refresh=layout is not None and time.monotonic()>=kick_refresh
        if refresh:
            commands.extend(dict(type='get_arrangement_clips',params={'track_index':i}) for i in order[2:4])
            if kick_group is not None:
                commands.append(dict(type='get_group_info',params={'track_index':kick_group}))
        if folded and layout is not None:
            commands.append(dict(type='get_session_snapshot',params={}))
        try:
            results=call('batch',commands=commands)['results']
            break
        except ValueError as exc:
            if attempt or 'track index out of range' not in str(exc).lower():raise
            count=layout=None
    s=results[0]['result']
    if s['track_count']!=count:
        count=s['track_count']
        layout=None
        return {'wrong':True}
    tracks=[x['result'] for x in results[1:count+1]]
    extra={x['type']:x['result'] for x in results[count+1:]}
    names=tuple(t['track'] for t in tracks)
    if names!=layout:
        if count<6:
            return transport_state(s,tracks,list(range(count)))
        # Display names can change (or be duplicated) without changing the instrument.
        snapshot=extra.get('get_session_snapshot') or call('get_session_snapshot')
        live=snapshot['tracks']
        if tuple(t['name'] for t in live)!=names:
            return  # A rename landed between reads. Retry with one consistent layout.
        indices={t['id']:i for i,t in enumerate(live)}
        if slot_ids and snapshot['snapshot_scope']==slot_scope and all(k in indices for k in slot_ids):
            order=[indices[k] for k in slot_ids]
            drums=[call('get_arrangement_clips',track_index=i)['clips'] for i in order[2:4]]
        else:
            # Map the six profile voices from the arrangement, skipping group lanes.
            clips=arrangement_clips(call,count)
            midi_lanes=[i for i,t in enumerate(live) if clips[i] is not None and t['type']=='midi']
            audio_lanes=[i for i,t in enumerate(live) if clips[i] is not None and t['type']=='audio']
            if len(midi_lanes)<3 or len(audio_lanes)<3:
                return transport_state(s,tracks[:6],list(range(6)))
            order=[*midi_lanes[:2],*audio_lanes[:3],midi_lanes[2]]
            slot_scope=snapshot['snapshot_scope']
            slot_ids=tuple(live[i]['id'] for i in order)
            drums=[clips[i] for i in order[2:4]]
        refresh_drums(*drums)
        parent=call('get_group_info',track_index=order[2]).get('group_track')
        kick_group=names.index(parent) if names.count(parent)==1 else None
        same_group=kick_group is not None and call('get_group_info',track_index=order[3]).get('group_track')==parent
        folded=kick_group is not None and call('get_group_info',track_index=kick_group)['fold_state']
        extra['get_session_snapshot']=snapshot
        layout=names
    elif refresh:
        # Both clip queries have the same command type. Preserve their order.
        refresh_drums(*(row['result']['clips'] for row in results[count+1:count+3]))
        folded=bool(extra.get('get_group_info',{}).get('fold_state'))
    # Hidden child meters can read zero. Use the group's output as a silence
    # gate only, never as the child's level or timing.
    fallback=[0,0]
    if folded and kick_group is not None and 'get_session_snapshot' in extra:
        mix=extra['get_session_snapshot']['tracks']
        parent=tracks[kick_group]
        group=mix[kick_group]
        solo=any(t['soloed'] for t in mix)
        if not group['muted'] and max(parent['left'] or 0,parent['right'] or 0)>.01:
            for j,index in enumerate(order[2:4]):
                if j==1 and not same_group:continue
                child=mix[index]
                if not child['muted'] and (not solo or child['soloed'] or group['soloed']):
                    fallback[j]=child['volume'] or 0
    tracks=[tracks[i] for i in order]
    midi=track_notes(profile['set_path'],profile['midi_ids'][0])
    modular=track_notes(profile['set_path'],profile['midi_ids'][1])
    state=transport_state(s,tracks,order)
    state.update(midi=midi,modular=modular,kickWindows=kick_windows,
                 kickWave=kick_wave,kickFallback=fallback[0],
                 percWindows=perc_windows,percWave=perc_wave,percFallback=fallback[1])
    return state
