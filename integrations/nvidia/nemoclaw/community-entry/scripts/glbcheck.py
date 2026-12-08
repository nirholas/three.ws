# SPDX-FileCopyrightText: Copyright (c) 2026 three.ws
# SPDX-License-Identifier: Apache-2.0
"""Read a GLB's size and triangle count from the file itself, independent of
what the agent reported. Standard library only; runs inside the sandbox.

    python3 glbcheck.py /sandbox/workspace/treasure-chest.glb

Prints one JSON line per file. Triangles: for each mesh primitive whose mode
is 4 (TRIANGLES) or absent, its index count divided by 3, or its POSITION
count divided by 3 when it has no indices.
"""

import json
import os
import struct
import sys


def check(path):
    with open(path, 'rb') as f:
        data = f.read()
    magic, version, length = struct.unpack_from('<4sII', data, 0)
    if magic != b'glTF':
        return {'file': path, 'bytes': len(data), 'error': 'not a GLB (no glTF magic)'}
    chunk_length, _chunk_type = struct.unpack_from('<II', data, 12)
    gltf = json.loads(data[20:20 + chunk_length])
    triangles = 0
    for mesh in gltf.get('meshes', []):
        for prim in mesh['primitives']:
            if prim.get('mode', 4) != 4:
                continue
            accessor = prim['indices'] if 'indices' in prim else prim['attributes']['POSITION']
            triangles += gltf['accessors'][accessor]['count'] // 3
    return {'file': path, 'bytes': os.path.getsize(path), 'magic': magic.decode(), 'glb_version': version,
            'header_length': length, 'triangles': triangles, 'extensions': gltf.get('extensionsUsed', [])}


if __name__ == '__main__':
    for p in sys.argv[1:]:
        print(json.dumps(check(p)))
