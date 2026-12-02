"""Write self-contained SVG floor images while preserving the map's calibrated frame."""
import copy
import json
import pathlib
import sys
import xml.etree.ElementTree as ET

SVG = "http://www.w3.org/2000/svg"
ET.register_namespace("", SVG)
ET.register_namespace("xlink", "http://www.w3.org/1999/xlink")
settings = json.loads(sys.argv[1])
root = ET.fromstring(sys.stdin.buffer.read())
root.set("width", str(settings["width"]))
root.set("height", str(settings["height"]))
for floor in settings["floors"]:
    image = copy.deepcopy(root)
    groups = [node for node in image if node.tag == f"{{{SVG}}}g" and node.get("id")]
    if not any(node.get("id") == floor["group"] for node in groups):
        raise ValueError(f"Missing SVG group {floor['group']}")
    for node in groups:
        if node.get("id") != floor["group"] and node.get("data-keep-with-group") != floor["group"]:
            image.remove(node)
    path = pathlib.Path(settings["directory"], floor["filename"])
    ET.ElementTree(image).write(path, encoding="utf-8")
