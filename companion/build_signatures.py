"""Build the bundled offline matching index from a prepared Tarkov.dev template directory."""
import argparse
import gzip
import json
from pathlib import Path

import numpy as np
from PIL import Image

from recognition import SIGNATURES, template_record
from prepare_templates import requires_label, type_label_policy


def build(directory, output, catalogs):
    index = json.loads((directory / 'manifest.json').read_text(encoding='utf-8'))
    label_policies = {}
    for path in catalogs:
        opener = gzip.open if path.suffix == '.gz' else open
        with opener(path, 'rt', encoding='utf-8-sig') as source:
            for row in json.load(source)['items']:
                policy = type_label_policy(row.get('types'))
                if policy is not None:
                    label_policies[row['id']] = label_policies.get(row['id'], False) or policy
    ids, sizes, capacity, risky, hashes, vectors, colors, glyphs, aspects = [], [], [], [], [], [], [], [], []
    for item in sorted(index['items'],key=lambda item: item['id']):
        with Image.open(directory / item['file']) as image:
            record = template_record(np.asarray(image.convert('RGB')),item['width'],item['height'])
        if record is None:
            continue
        vector, color, label = record
        # The third supported orientation is a half-turn of the second signature.
        vectors.append(np.rint(127*vector/np.max(np.abs(vector),axis=1,keepdims=True)).astype(np.int8))
        colors.append(np.rint(color*255).astype(np.uint8))
        glyphs.append(np.rint(label[0]*255/np.max(label[0])).astype(np.uint8) if label else np.zeros(48*12,np.uint8))
        aspects.append(label[1] if label else 0)
        ids.append(item['id'])
        sizes.append([item['width'],item['height']])
        capacity.append(item.get('stackMaxSize') or 0)
        hashes.append(item['sha256'])
        risky.append(requires_label(item.get('labelRequired'), label_policies.get(item['id'])))
    np.savez_compressed(output, ids=np.array(ids,dtype='S24'), sizes=np.uint8(sizes), capacity=np.int32(capacity),
                        risky=np.array(risky,dtype=bool), hashes=np.array(hashes,dtype='S64'),
                        vectors=vectors, colors=colors, glyphs=glyphs, aspects=np.float16(aspects), version=np.uint8(1))
    print(f'{len(ids)} signatures, {output.stat().st_size:,} bytes')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory',type=Path)
    parser.add_argument('--output',type=Path,default=SIGNATURES)
    parser.add_argument('--catalog', type=Path, action='append',
                        help='Normalized mode snapshot or character export; repeat to include other modes')
    args = parser.parse_args()
    defaults = sorted((Path(__file__).resolve().parents[1] / 'public/data').glob('snapshot*.json.gz'))
    build(args.directory,args.output,args.catalog or defaults)
