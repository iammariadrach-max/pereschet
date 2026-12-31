"""Generate compact RuBERT-tiny2 weights from data files, never pickle."""
from array import array
from base64 import b64encode
from hashlib import sha256
import json
from pathlib import Path
import re
import sys

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parents[2]
CACHE = PROJECT / ".cache/bert"
if sys.byteorder != "little":
    raise RuntimeError("Run on a little-endian machine")


def checked(name, digest):
    data = (CACHE / name).read_bytes()
    if sha256(data).hexdigest() != digest:
        raise RuntimeError(f"Unrecognized version of {name}")
    return data


model = checked("model.safetensors", "26ebb6db2a68593c54c74902d7a74f332da66297693f965cc9f1b0af4abf3894")
size = int.from_bytes(model[:8], "little")
meta = json.loads(model[8:8+size])
raw = memoryview(model)[8+size:]
vocabulary = checked("vocab.txt", "f056a69b097422652053bf87565c35543e5d81540ca4b7dddd28de4157a969e0")
vocab = {token: i for i, token in enumerate(vocabulary.decode().splitlines())}


def pieces(word):
    start = 0
    while start < len(word):
        for end in range(len(word), start, -1):
            t = ("" if not start else "##") + word[start:end]
            if t in vocab:
                yield t
                start = end
                break
        else:
            yield "[UNK]"
            return


training = json.loads((HERE.parent / "train.json").read_text())
words = set(json.loads((PROJECT / "backend/vocabulary.json").read_text()))
for row in training:
    words.update(re.findall("[а-яё]+", row["label"].lower().replace("ё", "е")))
keep = {"[CLS]", "[SEP]", "[UNK]"}
for word in words:
    keep.update(pieces(word))
# Allow segmentation of unseen Russian inflections without a remote dictionary.
keep.update(t for t in vocab if re.fullmatch(r"(##)?[а-яё]", t))
tokens = sorted(keep, key=vocab.get)


def encode(data):
    return b64encode(data).decode("ascii")


weights = {}
for key, spec in meta.items():
    if not key.startswith(("bert.embeddings.", "bert.encoder.")) or key.endswith("position_ids"):
        continue
    assert spec["dtype"] == "F32"
    start, end = spec["data_offsets"]
    data = raw[start:end]
    name = key.removeprefix("bert.")
    if len(spec["shape"]) == 1:
        weights[name] = [encode(data)]
        continue
    rows, width = spec["shape"]
    indices = range(rows)
    if "word_embeddings" in key:
        indices = [vocab[t] for t in tokens]
    elif "position_embeddings" in key:
        indices = range(32)
    elif "token_type_embeddings" in key:
        indices = [0]
    scales = array("f")
    values = array("b")
    floats = data.cast("f")
    for idx in indices:
        row = floats[idx*width:(idx+1)*width]
        scale = max(abs(min(row)), abs(max(row))) / 127 or 1
        scales.append(scale)
        values.extend(round(value / scale) for value in row)
    weights[name] = [encode(values), encode(scales)]
result = {"tokens":tokens, "weights":weights}
(HERE / "model.json").write_text(json.dumps(result, ensure_ascii=False, separators=(",",":"))+"\n")
print(len(tokens), "word pieces,", len(weights), "tensors")
