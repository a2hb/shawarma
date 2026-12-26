"""Draws the badge "Music made with Shawarma" (shared/src/badge.ts) into public/brand: light and dark, SVG and PNG.
The words are outlines of the site's own font, so the picture needs no font. Run once, when the badge changes:
  <python with fonttools and brotli> scripts/brand/badge.py      (from studio/app; rsvg-convert makes the PNGs)
"""
import pathlib, re, subprocess
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

APP = pathlib.Path(__file__).resolve().parents[2]
W, H = 228, 40
INK = {'light': ('#fafaf9', '#161616', '#d6d3d1'), 'dark': ('#161616', '#fafaf9', '#44403c')}  # paper, ink, edge
font = instantiateVariableFont(TTFont(APP / 'node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2'), {'wght': 500})
glyphs, cmap, hmtx, upm = font.getGlyphSet(), font.getBestCmap(), font['hmtx'], font['head'].unitsPerEm

def words(text, x, y, size):
    k, out = size / upm, []
    for ch in text:
        g = cmap[ord(ch)]
        pen = SVGPathPen(glyphs, ntos=lambda n: f'{n:.2f}'.rstrip('0').rstrip('.'))
        glyphs[g].draw(TransformPen(pen, (k, 0, 0, -k, x, y)))
        out.append(pen.getCommands())
        x += hmtx[g][0] * k
    return ''.join(out), x

mark = re.search(r'<g .*</g>', (APP / 'public/favicon.svg').read_text(), re.S).group(0)
for theme, (paper, ink, edge) in INK.items():
    path, end = words('Music made with Shawarma', 42, 24.6, 13)
    assert end < W - 10, end
    icon = mark.replace('#fff8ef', ink)  # the skewer; brand-assets.mjs then sets the mark's place
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" aria-label="Music made with Shawarma">'
           f'<rect x=".5" y=".5" width="{W - 1}" height="{H - 1}" rx="9.5" fill="{paper}" stroke="{edge}"/>'
           f'<g transform="translate(9 5) scale(.47)">{icon}</g><path fill="{ink}" d="{path}"/></svg>\n')
    out = APP / f'public/brand/music-made-with-shawarma-{theme}.svg'
    out.write_text(svg)
    subprocess.run(['rsvg-convert', '-w', str(W * 2), '-o', str(out.with_suffix('.png')), str(out)], check=True)
    print(out.name, round(end), len(svg))
