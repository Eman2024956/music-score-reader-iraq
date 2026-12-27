#!/usr/bin/env python3
"""Draws the Maestro Desk icon, splash and store pictures. Needs rsvg-convert and magick.
Run from the project folder:  python3 tool/brand/make.py"""
import json, os, subprocess, tempfile

INK, INK2, VIOLET, GOLD = '#15123a', '#2c2175', '#5a3fe0', '#f6b93b'
RES = 'android/app/src/main/res'
IOS = 'ios/Runner/Assets.xcassets'

def mark(white='#ffffff', gold=GOLD, cork='#e2932a'):
    """An M of two joined notes, one stroke of it the conductor's baton. Centred on 0,0, inside a circle of radius 345."""
    return f'''<g stroke-linecap="round" stroke-linejoin="round" fill="none">
      <path d="M-150 175V-150L18 60" stroke="{white}" stroke-width="54"/>
      <path d="M190 175V-105" stroke="{white}" stroke-width="54"/>
      <g fill="{white}"><ellipse cx="-198" cy="182" rx="82" ry="58" transform="rotate(-22 -198 182)"/>
      <ellipse cx="142" cy="182" rx="82" ry="58" transform="rotate(-22 142 182)"/></g>
      <path d="M18 60L262 -245" stroke="{gold}" stroke-width="30"/>
      <path d="M18 60L78 -15" stroke="{cork}" stroke-width="62"/></g>'''

def svg(w, h, body, defs=''):
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}"><defs>{defs}</defs>{body}</svg>'

GLOW = f'''<linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{INK2}"/><stop offset="1" stop-color="{INK}"/></linearGradient>
<radialGradient id="g" cx=".68" cy=".22" r=".75"><stop offset="0" stop-color="{VIOLET}" stop-opacity=".85"/><stop offset="1" stop-color="{VIOLET}" stop-opacity="0"/></radialGradient>'''

def background(w, h):
    return f'<rect width="{w}" height="{h}" fill="url(#b)"/><rect width="{w}" height="{h}" fill="url(#g)"/>'

def at(x, y, scale, body):
    return f'<g transform="translate({x} {y}) scale({scale})">{body}</g>'

def words(x, y, size, anchor='middle', fill='#ffffff'):
    return f'<text x="{x}" y="{y}" font-family="Avenir Next" font-weight="600" font-size="{size}" text-anchor="{anchor}" fill="{fill}">Maestro Desk</text>'

def png(source, path, width, opaque=False):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with tempfile.NamedTemporaryFile('w', suffix='.svg') as f:
        f.write(source); f.flush()
        subprocess.run(['rsvg-convert', '-w', str(width), f.name, '-o', path], check=True)
    if opaque:  # the App Store refuses an icon with transparency
        subprocess.run(['magick', path, '-background', INK, '-alpha', 'remove', '-alpha', 'off', 'PNG24:' + path], check=True)

def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, 'w').write(text)

square = svg(1024, 1024, background(1024, 1024) + at(512, 525, 1.12, mark()), GLOW)
rounded = svg(1024, 1024, f'<clipPath id="c"><rect x="64" y="64" width="896" height="896" rx="200"/></clipPath><g clip-path="url(#c)">{background(1024, 1024)}</g>' + at(512, 524, .98, mark()), GLOW)
# adaptive icon: 108dp, only the middle 66dp are always visible
layer = lambda body: svg(1080, 1080, body, GLOW)
front, back = layer(at(540, 548, .8, mark())), layer(background(1080, 1080))
mono = layer(at(540, 548, .8, mark('#fff', '#fff', '#fff')))
# splash icon of Android 12+: 288dp, the middle circle of 192dp is visible
splash = svg(1152, 1152, at(576, 584, 1.05, mark()))
branding = svg(800, 320, words(400, 190, 92))
together = svg(1000, 1000, at(500, 400, 1.0, mark()) + words(500, 890, 112))

for name, k in dict(mdpi=1, hdpi=1.5, xhdpi=2, xxhdpi=3, xxxhdpi=4).items():
    png(rounded, f'{RES}/mipmap-{name}/ic_launcher.png', int(48 * k))
    png(front, f'{RES}/mipmap-{name}/ic_launcher_foreground.png', int(108 * k))
    png(back, f'{RES}/mipmap-{name}/ic_launcher_background.png', int(108 * k))
    png(mono, f'{RES}/mipmap-{name}/ic_launcher_monochrome.png', int(108 * k))
    png(splash, f'{RES}/drawable-{name}/splash_icon.png', int(288 * k))
    png(branding, f'{RES}/drawable-{name}/splash_branding.png', int(200 * k))
    png(together, f'{RES}/drawable-{name}/splash_picture.png', int(220 * k))
write(f'{RES}/mipmap-anydpi-v26/ic_launcher.xml', '''<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@mipmap/ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
    <monochrome android:drawable="@mipmap/ic_launcher_monochrome" />
</adaptive-icon>
''')

for image in json.load(open(f'{IOS}/AppIcon.appiconset/Contents.json'))['images']:
    size = round(float(image['size'].split('x')[0]) * int(image['scale'][0]))
    png(square, f"{IOS}/AppIcon.appiconset/{image['filename']}", size, opaque=True)
for suffix, k in {'': 1, '@2x': 2, '@3x': 3}.items():
    png(together, f'{IOS}/LaunchImage.imageset/LaunchImage{suffix}.png', 220 * k)

png(square, 'release/store/icon-512.png', 512, opaque=True)
staff = ''.join(f'<path d="M0 {y}H1024" stroke="#fff" stroke-opacity=".07" stroke-width="3"/>' for y in range(150, 351, 50))
png(svg(1024, 500, background(1024, 500) + staff + at(250, 255, .56, mark()) + words(460, 262, 78, 'start')
    + '<text x="463" y="316" font-family="Avenir Next" font-size="29" fill="#d9d3ff">Scores, marks and rehearsal in one place</text>', GLOW),
    'release/store/feature-graphic-1024x500.png', 1024, opaque=True)
