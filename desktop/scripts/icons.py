# /// script
# requires-python = ">=3.11"
# dependencies = ["fonttools==4.60.1"]
# ///
import re
from pathlib import Path

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.svgLib.path import parse_path

NAMES = """
alert alert-fill arrow-down arrow-right beaker beaker-slash bell bell-fill book bug check check-circle check-circle-fill chevron-down chevron-left chevron-right
circle circle-slash clock comment comment-discussion copy dash device-mobile diff-added diff-modified diff-removed diff-renamed
dot-fill download eye file file-added file-diff file-directory file-directory-fill file-moved file-removed filter flame fold-down fold-up gear git-branch git-commit git-merge git-pull-request
image issue-draft issue-opened iterations kebab-horizontal key link link-external milestone paperclip pencil people person
plus pr-abandoned pr-completed pr-open project repo repo-push rocket search sidebar-collapse sidebar-expand skip star stop stopwatch sync tag tasklist thumbsup trash
trophy unfold x x-circle-fill
""".split()

HERE = Path(__file__).parent.parent
ICONS = HERE.parent / "node_modules/@primer/octicons-react/dist/icons"
OWN = {
    "beaker-slash": ("BeakerSlashIcon.tsx", "PATH"),
    "pr-abandoned": ("PrIcon.tsx", "ABANDONED"),
    "pr-completed": ("PrIcon.tsx", "COMPLETED"),
    "pr-open": ("PrIcon.tsx", "OPEN"),
}
EM = 1600


def paths(name: str) -> list[str]:
    if name in OWN:
        file, constant = OWN[name]
        return re.findall(rf"const {constant} =\s*'([^']+)'", (HERE.parent / "client/src/ui" / file).read_text())
    source = (ICONS / ("".join(p.capitalize() for p in name.split("-")) + "Icon.mjs")).read_text()
    small = source[source.index('"16": {') : source.index('"24": {') if '"24": {' in source else None]
    return re.findall(r'\bd: "([^"]+)"', small)


glyphs = {".notdef": TTGlyphPen(None).glyph()}
codes = {}
for i, name in enumerate(NAMES):
    pen = TTGlyphPen(None)
    for d in paths(name):
        parse_path(d, TransformPen(Cu2QuPen(pen, 1.0, reverse_direction=False), (EM / 16, 0, 0, -EM / 16, 0, EM)))
    glyphs[name] = pen.glyph()
    codes[0xE000 + i] = name

font = FontBuilder(EM, isTTF=True)
font.setupGlyphOrder(list(glyphs))
font.setupCharacterMap(codes)
font.setupGlyf(glyphs)
font.setupHorizontalMetrics({n: (EM, getattr(glyphs[n], "xMin", 0) or 0) for n in glyphs})
font.setupHorizontalHeader(ascent=EM, descent=0)
font.setupNameTable({"familyName": "Pocket Icons", "styleName": "Regular", "psName": "PocketIcons-Regular"})
font.setupOS2(sTypoAscender=EM, sTypoDescender=0, sTypoLineGap=0, usWinAscent=EM, usWinDescent=0)
font.setupPost()
font.font["head"].created = font.font["head"].modified = 0
font.font.recalcTimestamp = False
font.save(HERE / "assets/icons.ttf")

arms = "\n".join(f'        "{n}" => "{chr(c)}"' for c, n in codes.items())
(HERE / "src/icons.blood").write_text(
    f"// Generated from the Octicons by scripts/icons.py.\nnamespace pocket\n\npub fn glyph(name: str) -> str {{\n    match name {{\n{arms}\n        _ => \"\"\n    }}\n}}\n"
)
