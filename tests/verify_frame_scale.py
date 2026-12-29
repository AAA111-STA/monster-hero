"""Validate the two exported test frames against WGS84 along their centre parallels."""

import json
from pathlib import Path
from xml.etree import ElementTree as ET

from pyproj import Geod

out = Path("build/qa/studio-audit")
data = json.loads((out / "frame-views.json").read_text())
svg = ET.parse(out / "frame-bound.svg")
images = svg.findall(".//{*}image")
geod = Geod(ellps="WGS84")
for i, (name, expected) in enumerate([("main", 200000), ("overview", 900000)]):
    (lon, lat), z = data[name]
    px = float(images[i].attrib["width"])
    dlon = 360 * round(px) / (512 * 2**z)
    line = geod.line_length(
        [lon + dlon * (j / 100 - 0.5) for j in range(101)], [lat] * 101
    )
    scale = line / (px / 4000)
    print(
        name,
        "frame width",
        px / 4,
        "mm at",
        round(lat, 6),
        "ground m",
        round(line, 4),
        "ratio",
        round(scale, 4),
    )
    assert abs(scale / expected - 1) < 0.0001
print("PASS independent WGS84 check")
