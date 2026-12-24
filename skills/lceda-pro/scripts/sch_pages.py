"""Offline multi-sheet inventory. Groups are review candidates, never a netlist or BOM."""
import argparse
from collections import defaultdict, Counter
import json
from pathlib import Path
import zipfile


def read_stream(stream):
    docs = {}
    active = None
    wanted = {'SCH_PAGE':{'META','COMPONENT','ATTR'},'SCH':{'META'},'PCB':{'META','COMPONENT','ATTR'},
              'DEVICE':{'META'},'SYMBOL':{'PART'},'BOARD':{'META'}}
    for line in stream:
        if not line.strip():
            continue
        head, payload = line.decode('utf-8-sig').strip().split('||',1)
        if payload.endswith('|'):
            payload = payload[:-1]
        head = json.loads(head)
        kind = head['type']
        if kind == 'DOCHEAD':
            doc = json.loads(payload)
            active = None
            if doc['docType'] in wanted:
                key = (doc['docType'],doc['uuid'])
                if key in docs:
                    raise ValueError('Repeated document, verify revision: '+str(key))
                active = docs[key] = defaultdict(dict)
        elif active is not None and kind in wanted[key[0]]:
            if payload.strip():
                active[kind][head['id']] = json.loads(payload)
            else:
                active[kind].pop(head['id'],None)
    return docs


def attrs(records):
    out = defaultdict(dict)
    for k,v in records.get('COMPONENT',{}).items():
        out[k].update(v.get('attrs') or {})
    for v in records.get('ATTR',{}).values():
        out[v.get('parentId')][v.get('key')] = v.get('value')
    return out


def meta(doc):
    return next(iter(doc.get('META',{}).values()),{})


def assess(rows,library_parts,pcb):
    vals = lambda key: sorted({r[key] for r in rows if r.get(key)})
    flags = []
    for field in ('uid','device','footprint','symbol','value','to_pcb','in_bom','channel'):
        if len(vals(field))>1:
            flags.append('MIXED_'+field.upper())
    if any(not r.get('uid') or not r.get('device') or not r.get('part') for r in rows):
        flags.append('IDENTITY_INCOMPLETE')
    if len(rows)>len(vals('part')):
        flags.append('CHECK_REPEATED_OR_BLANK_PART')
    missing,extra = [],[]
    if len(vals('symbol'))==1 and vals('symbol')[0] in library_parts:
        known = set(library_parts[vals('symbol')[0]])
        missing = sorted(known-set(vals('part')))
        extra = sorted(set(vals('part'))-known)
        if missing or extra:
            flags.append('CHECK_LIBRARY_UNITS')
    elif len(rows)>1:
        flags.append('UNVERIFIED_LIBRARY_UNITS')
    if len(pcb)>1:
        flags.append('MULTIPLE_PCB_MATCHES')
    if len(pcb)==1:
        for k in ('uid','device','footprint'):
            if pcb[0].get(k) and vals(k) and pcb[0][k] not in vals(k):
                flags.append('PCB_MISMATCH_'+k.upper())
        if vals('to_pcb')==['no']:
            flags.append('PCB_EXCLUSION_CONFLICT')
    elif not pcb and vals('to_pcb')!=['no']:
        flags.append('CHECK_PCB_MAPPING')
    return dict(units=rows,pcb_candidates=pcb,flags=flags,unplaced_library_units=missing,unknown_units=extra)


def inventory(docs):
    def select(kind):
        return {uid:d for (t,uid),d in docs.items() if t==kind}
    devices={uid:meta(d).get('attributes') or {} for uid,d in select('DEVICE').items()}
    symbols={uid:list(d.get('PART',{})) for uid,d in select('SYMBOL').items()}
    pages=select('SCH_PAGE')
    sch=select('SCH')
    pcbs=select('PCB')
    result=[]
    for sid,s in sch.items():
        board=meta(s).get('board')
        page_keys=[key for key,p in pages.items() if meta(p).get('schematic')==sid]
        page_keys.sort(key=lambda key:(meta(pages[key]).get('zIndex') is None,meta(pages[key]).get('zIndex') or 0,key))
        groups=defaultdict(list)
        by_uid=defaultdict(set)
        nets=defaultdict(list)
        board_refs=defaultdict(list)
        summary=[]
        unnamed=[]
        for pid,p in pcbs.items():
            if not board or meta(p).get('board')!=board:
                continue
            attributes=attrs(p)
            for k in p.get('COMPONENT',{}):
                a=attributes[k]
                if a.get('Designator'):
                    board_refs[a['Designator']].append(dict(pcb=pid,id=k,device=a.get('Device'),
                        uid=a.get('Unique ID'),footprint=a.get('Footprint')))
        for key in page_keys:
            p=pages[key]
            aa=attrs(p)
            refs=set()
            qty=0
            for cid,c in p.get('COMPONENT',{}).items():
                a=aa[cid]
                ref=a.get('Designator')
                if not ref:
                    if a.get('Unique ID') and a.get('Device'):
                        unnamed.append(dict(page=key,id=cid,uid=a['Unique ID'],device=a['Device']))
                    continue
                refs.add(ref)
                qty+=1
                dev=devices.get(a.get('Device'),{})
                get=lambda name:a.get(name) or dev.get(name)
                row=dict(page=key,order=meta(p).get('zIndex'),component=cid,part=c.get('partId'),
                         uid=a.get('Unique ID'),channel=a.get('Channel ID'),device=a.get('Device'),
                         footprint=get('Footprint'),symbol=get('Symbol'),value=get('Value'),
                         in_bom=get('Add into BOM'),to_pcb=get('Convert to PCB'))
                groups[ref].append(row)
                if row['uid']:
                    by_uid[row['uid']].add(ref)
            for attr in p.get('ATTR',{}).values():
                k,n=attr.get('key'),attr.get('value')
                if k in ('NET','Global Net Name') and isinstance(n,str) and n.strip():
                    nets[n].append(dict(page=key,order=meta(p).get('zIndex'),kind=k,parent=attr.get('parentId')))
            summary.append(dict(page=key,title=meta(p).get('title'),order=meta(p).get('zIndex'),
                                symbol_instances_with_reference=qty,distinct_references=len(refs)))
        review={}
        collisions={u:sorted(v) for u,v in by_uid.items() if len(v)>1}
        for ref,rows in groups.items():
            obj=assess(rows,symbols,board_refs[ref])
            if any(row['uid'] in collisions for row in rows):
                obj['flags'].append('UID_REUSED_ACROSS_REFERENCES')
            if obj['flags'] or len(rows)>1:
                review[ref]=obj
        result.append(dict(schematic=sid,board=board,title=meta(s).get('title'),pages=summary,
            distinct_references=len(groups),references_to_review=review,uid_collisions=collisions,
            missing_designator_candidates=unnamed,pcb_only_references=sorted(set(board_refs)-set(groups)),
            cross_page_names={n:v for n,v in nets.items() if len({t['page'] for t in v})>1}))
    return dict(schematics=result,unassociated_pages=[k for k,p in pages.items() if meta(p).get('schematic') not in sch],
                limits='每个 SCH 单独初筛，按板关联 PCB。相同位号和同名网络仅是候选。父子图、复用通道、隐藏脚、库继承、缺页及多板须结合原生网表、BOM、PCB 和 ERC 复核。页序取 zIndex。')


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('project',type=Path)
    args=ap.parse_args()
    try:
        if args.project.suffix.lower()=='.epru':
            with args.project.open('rb') as f:
                docs=read_stream(f)
        else:
            with zipfile.ZipFile(args.project) as z:
                names=[n for n in z.namelist() if n.lower().endswith('.epru')]
                if len(names)!=1:
                    raise ValueError('Select a single .epru stream')
                with z.open(names[0]) as f:
                    docs=read_stream(f)
        report=inventory(docs)
        if not report['schematics']:
            raise ValueError('No SCH document')
        print(json.dumps(report,ensure_ascii=False,indent=2))
    except (KeyError,TypeError,ValueError,AttributeError,OSError,zipfile.BadZipFile) as exc:
        ap.error(str(exc))


if __name__=='__main__':
    main()
