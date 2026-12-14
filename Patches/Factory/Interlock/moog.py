import gzip
import xml.etree.ElementTree as ET

cache = {}

def track_notes(set_path, track_id):
    # Saved Live Set IDs survive renames and differ from the runtime snapshot IDs.
    cache_key, notes = cache.get(track_id, (None, []))
    try:
        key = (set_path, set_path.stat().st_mtime_ns, track_id)
        if key == cache_key:
            return notes
        with gzip.open(set_path) as stream:
            tracks = ET.parse(stream).findall('LiveSet/Tracks/MidiTrack')
        target = next((t for t in tracks if t.get('Id') == str(track_id)), None)
        if target is None:
            return []
        events = []
        for clip in target.findall('DeviceChain/MainSequencer/ClipTimeable/ArrangerAutomation/Events/MidiClip'):
            def value(path, default='0'):
                element = clip.find(path)
                return element.get('Value', default) if element is not None else default
            if value('Disabled')=='true':
                continue
            start = float(value('CurrentStart',clip.get('Time')))
            end = float(value('CurrentEnd'))
            lo,hi = float(value('Loop/LoopStart')),float(value('Loop/LoopEnd'))
            offset = lo+float(value('Loop/StartRelative'))
            loop = value('Loop/LoopOn')=='true' and hi>lo
            for lane in clip.findall('Notes/KeyTracks/KeyTrack'):
                pitch = int(lane.find('MidiKey').get('Value'))
                for n in lane.findall('Notes/MidiNoteEvent'):
                    if n.get('IsEnabled')=='false':
                        continue
                    t = float(n.get('Time'))
                    if loop and t>=hi:
                        continue
                    onset = start+t-offset
                    while onset<end:
                        if onset>=start:
                            duration = min(float(n.get('Duration')),end-onset)
                            events.append([round(onset,6),duration,pitch,round(float(n.get('Velocity')),2)])
                        if not loop or t<lo:
                            break
                        onset += hi-lo
        notes=sorted(events)
        cache[track_id]=(key,notes)
        return notes
    except (OSError,ET.ParseError,EOFError,ValueError,AttributeError):
        return notes
