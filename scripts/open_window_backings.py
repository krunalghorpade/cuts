"""Open the original Blender GLB wall backings, preserving the narrow mortar joints.

Run with Python + NumPy from the checkout. Source coordinates are in metres.
The result is real cut geometry in both the public renderer and other glTF viewers.
"""
from pathlib import Path
import json
import math
import re
import struct
import subprocess
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
MODELS = ROOT / 'dist/models'
TYPES = {5121:'u1', 5123:'<u2', 5125:'<u4', 5126:'<f4'}
LENGTHS = {'SCALAR':1, 'VEC2':2, 'VEC3':3, 'VEC4':4}
PLAN = json.loads(subprocess.check_output(['node','--input-type=module','-e',
    "import {levels,openingsFor} from './dist/plan.js';console.log(JSON.stringify(levels.map(openingsFor)))"], cwd=ROOT))

def split(polygon, axis, bound):
    """Return the parts below and above one plane, interpolating every attribute."""
    if not polygon: return [], []
    coordinates = [v[axis] for v in polygon]
    if max(coordinates) <= bound: return polygon, []
    if min(coordinates) >= bound: return [], polygon
    low, high = [], []
    for i, a in enumerate(polygon):
        b = polygon[(i+1) % len(polygon)]
        da, db = a[axis] - bound, b[axis] - bound
        if da <= 0: low.append(a)
        if da >= 0: high.append(a)
        if da*db < 0:
            middle = a + (b-a) * (da/(da-db))
            low.append(middle); high.append(middle)
    return low, high

def subtract(polygon, across, rect):
    """Partition first by glazed column and then row, retaining the joints."""
    left, right, sill, head, dx, dy, gap, origin_x, origin_y = rect
    before, middle = split(polygon, across, left)
    middle, after = split(middle, across, right)
    below,middle = split(middle,1,sill)
    middle,above = split(middle,1,head)
    keep = [before,after,below,above]
    # The grout runs are continuous. Preserve one strip for each joint so large
    # glazed bays do not need separate mortar meshes around each individual brick.
    for axis,lo,hi,pitch,origin in [(across,left,right,dx,origin_x),(1,sill,head,dy,origin_y)]:
        if not pitch or not middle: continue
        remaining = middle
        for i in range(math.ceil((lo-gap-origin)/pitch),math.floor((hi+gap-origin)/pitch)+1):
            center=origin+i*pitch
            _,remaining=split(remaining,axis,center-gap)
            joint,remaining=split(remaining,axis,center+gap)
            keep.append(joint)
    return [p for p in keep if len(p)>=3]

def repair(path, cinema=False):
    data = path.read_bytes()
    size = struct.unpack_from('<I',data,12)[0]
    doc = json.loads(data[20:20+size])
    if doc.get('asset',{}).get('extras',{}).get('gardenApertures'): return
    blob = bytearray(data[28+size:])
    def read(index):
        a=doc['accessors'][index]; v=doc['bufferViews'][a['bufferView']]
        n=LENGTHS[a['type']]; dtype=TYPES[a['componentType']]; width=np.dtype(dtype).itemsize
        return np.ndarray((a['count'],n),dtype,buffer=blob,offset=v.get('byteOffset',0)+a.get('byteOffset',0),
                          strides=(v.get('byteStride',n*width),width)).astype('f8')
    def write(original, values, index=False):
        old=doc['accessors'][original]
        kind=5125 if index and values.max()>65535 else old['componentType']
        dtype=TYPES[kind]
        values=(np.rint(values) if kind!=5126 else values).astype(dtype)
        blob.extend(bytes(-len(blob)%4)); offset=len(blob); blob.extend(values.tobytes())
        views=doc['bufferViews']; ref=len(views)
        views.append({'buffer':0,'byteOffset':offset,'byteLength':values.nbytes,'target':34963 if index else 34962})
        copy={k:v for k,v in old.items() if k not in ('bufferView','byteOffset','min','max')}
        copy.update(bufferView=ref,count=len(values),componentType=kind)
        if 'min' in old:
            copy['min']=values.min(axis=0).reshape(-1).tolist()
            copy['max']=values.max(axis=0).reshape(-1).tolist()
        doc['accessors'].append(copy)
        return len(doc['accessors'])-1
    changed=0
    for mesh in doc['meshes']:
        for pr in mesh['primitives']:
            material=doc['materials'][pr['material']]['name']
            rects=[]
            if cinema:
                if material!='M04 | Recessed charcoal grout': continue
                across=0
                rects=[(-1.01,2.55,.40,3.07,.224,.224,.008,-2.576,.391)]
            else:
                match=re.match(r'L0([123]) \| ([xz]) wall (-?[\d.]+) \|',mesh['name'])
                if not match: continue
                floor=int(match[1]); axis=match[2]; wall=float(match[3])
                across=2 if axis=='x' else 0
                if material=='M06 Recessed joinery':
                    for side,plane,lo,hi,_,kind in PLAN[floor-1]:
                        if side!=axis or abs(plane-wall)>.001 or kind!='glass': continue
                        high=(6.4 if floor==3 else 4.2)-.36
                        dx=(hi-lo)/max(1,round((hi-lo)/.24))
                        dy=(high-.36)/max(1,round((high-.36)/dx))
                        rects.append((lo,hi,.36,high,dx,dy,.003,lo,.36))
                if floor==1 and axis=='z' and wall==6 and material!='M04 Pressed garden glass':
                    rects.append((-3.96,-.40,.40,3.07,0,0,0,0,0))
            if not rects: continue
            attrs=pr['attributes']
            keys=['POSITION',*[k for k in attrs if k!='POSITION']]
            arrays=[read(attrs[k]) for k in keys]
            data=np.concatenate(arrays,axis=1); indices=read(pr['indices']).astype(int).reshape(-1,3)
            vertices=[]; mapping={}; triangles=[]
            for triangle in indices:
                polygons=[list(data[triangle])]
                for rect in rects:
                    polygons=[part for poly in polygons for part in subtract(poly,across,rect)]
                for poly in polygons:
                    vi=[]
                    for v in poly:
                        key=v.round(7).tobytes()
                        if key not in mapping:
                            mapping[key]=len(vertices);vertices.append(v)
                        vi.append(mapping[key])
                    triangles.extend([vi[0],vi[j],vi[j+1]] for j in range(1,len(vi)-1))
            if not triangles: raise ValueError('Unexpected empty repair: '+mesh['name'])
            values=np.asarray(vertices); start=0
            for name,original in zip(keys,arrays):
                end=start+original.shape[1]
                attrs[name]=write(attrs[name],values[:,start:end]); start=end
            pr['indices']=write(pr['indices'],np.asarray(triangles).reshape(-1,1),True); changed+=1
    if not changed: raise ValueError('Original wall backings missing in '+str(path))
    doc['asset'].setdefault('extras',{})['gardenApertures']=1
    blob.extend(bytes(-len(blob)%4));doc['buffers'][0]['byteLength']=len(blob)
    text=json.dumps(doc,separators=(',',':')).encode();text+=b' '*(-len(text)%4)
    payload=struct.pack('<II',len(text),0x4E4F534A)+text+struct.pack('<II',len(blob),0x004E4942)+blob
    path.write_bytes(struct.pack('<4sII',b'glTF',2,12+len(payload))+payload)
    print(path.name,changed,'wall primitives repaired')

if __name__=='__main__':
    repair(MODELS/'rooms/architecture.glb')
    repair(MODELS/'cinema-garden-wall.glb',True)
