#!/usr/bin/env python3
"""Draws the sample score that visitors see: Beethoven's "Ode to Joy" (public domain), engraved here, so nobody else's edition
is used. Needs rsvg-convert. Run from the project folder:  python3 tool/demo/make.py"""
import json, re, subprocess, tempfile

W, H, S = 1000, 1414, 10  # the app's page units; S: a staff space
STEP = 'CDEFGAB'

THEME = ['E4 E4 F4 G4', 'G4 F4 E4 D4', 'C4 C4 D4 E4', 'E4. D4_ D4-', 'E4 E4 F4 G4', 'G4 F4 E4 D4', 'C4 C4 D4 E4', 'D4. C4_ C4-',
         'D4 D4 E4 C4', 'D4 E4_ F4_ E4 C4', 'D4 E4_ F4_ E4 D4', 'C4 D4 G3-', 'E4 E4 F4 G4', 'G4 F4 E4 D4', 'C4 C4 D4 E4', 'D4. C4_ C4-']
SLOW = ['C3o', 'G2- B2-', 'C3- A2-', 'G2o', 'C3o', 'G2- B2-', 'C3- A2-', 'G2- C3-',
        'G2- C3-', 'G2- C3-', 'G2- C3-', 'A2- G2-', 'C3o', 'G2- B2-', 'C3- A2-', 'G2- C3-']
C, G = 'C3 E3 G3 E3', 'G2 B2 D3 B2'
MOVING = [C, G, C, 'C3 E3 G2-', C, G, C, 'G2 G2 C3-', 'G2 B2 C3 E3', 'G2 B2 C3 E3', 'G2 B2 C3 G2', 'A2 D3 G2-', C, G, C, 'G2 G2 C3-']
MELODY, BASS = THEME * 2, SLOW + MOVING
LENGTH = {'': 1, '.': 1.5, '_': .5, '-': 2, 'o': 4}

out = []
def line(x1, y1, x2, y2, w): out.append(f'<path d="M{x1:.1f} {y1:.1f}L{x2:.1f} {y2:.1f}" stroke="#000" stroke-width="{w}" fill="none"/>')
def text(x, y, size, value, anchor='start', style=''):
    out.append(f'<text x="{x}" y="{y}" font-family="Times New Roman" font-size="{size}" text-anchor="{anchor}" {style}>{value}</text>')

def clef(x, y, bass):  # y: the top line
    if bass:
        out.append(f'<circle cx="{x+4}" cy="{y+S}" r="3.6"/><path d="M{x+1} {y+8}C{x+3} {y-3} {x+22} {y-3} {x+21} {y+13}C{x+20} {y+25} {x+8} {y+32} {x-1} {y+36}C{x+9} {y+29} {x+15} {y+22} {x+15.5} {y+12}C{x+16} {y+1} {x+6} {y} {x+3} {y+7}Z"/>'
                   f'<circle cx="{x+27}" cy="{y+5}" r="2.1"/><circle cx="{x+27}" cy="{y+15}" r="2.1"/>')
    else:  # one stroke, curled around the G line
        out.append(f'<g fill="none" stroke="#000" stroke-linecap="round" stroke-linejoin="round"><path stroke-width="2.6" d="M{x+13} {y+34}C{x+7} {y+33} {x+7} {y+24} {x+14} {y+23.5}'
                   f'C{x+23} {y+23} {x+25} {y+39} {x+13} {y+40}C{x-2} {y+41} {x-4} {y+25} {x+5} {y+16}C{x+13} {y+8} {x+19} {y+2} {x+18} {y-8}C{x+17} {y-16} {x+10} {y-11} {x+10} {y-1}'
                   f'L{x+17} {y+48}C{x+18} {y+58} {x+7} {y+58} {x+6} {y+52}"/><circle cx="{x+8.5}" cy="{y+51}" r="2.4" fill="#000"/></g>')

def bar(notes, x, width, top, bass):
    beats, group = 0, []
    notes = [re.match(r'([A-G])(\d)(.?)', n).groups() for n in notes.split()]
    assert sum(LENGTH[n[2]] for n in notes) == 4, notes
    bottom = STEP.index('G') + 7 * 2 if bass else STEP.index('E') + 7 * 4  # the lowest line
    for name, octave, kind in notes:
        place = STEP.index(name) + 7 * int(octave) - bottom
        cx, cy = x + 20 + (width - 26) * beats / 4, top + 4 * S - place * S / 2
        beats += LENGTH[kind]
        for ledger in range(-2, place - 1, -2):
            line(cx - 11, top + 4 * S - ledger * S / 2, cx + 11, top + 4 * S - ledger * S / 2, 1.2)
        if kind == 'o':
            out.append(f'<path fill-rule="evenodd" d="M{cx-8.5} {cy}a8.5 5 0 1 0 17 0a8.5 5 0 1 0 -17 0M{cx-4} {cy-2}a4.4 3.6 35 1 0 8 4a4.4 3.6 35 1 0 -8 -4"/>')
            continue
        hollow = f'fill="#fff" stroke="#000" stroke-width="1.7"' if kind == '-' else ''
        out.append(f'<ellipse cx="{cx:.1f}" cy="{cy:.1f}" rx="{5.4 if hollow else 6.3}" ry="{3.5 if hollow else 4.4}" transform="rotate(-22 {cx:.1f} {cy:.1f})" {hollow}/>')
        if kind == '.': out.append(f'<circle cx="{cx+12:.1f}" cy="{cy - (S/2 if place % 2 == 0 else 0):.1f}" r="1.9"/>')
        up = place < 4
        sx, end = cx + (5.4 if up else -5.4), cy + (-34 if up else 34)
        line(sx, cy - (1.5 if up else -1.5), sx, end, 1.4)
        if kind == '_': group.append((sx, end))
    if len(group) == 2:
        (x1, y1), (x2, y2) = group
        out.append(f'<path d="M{x1-.7:.1f} {y1:.1f}L{x2+.7:.1f} {y2:.1f}v5L{x1-.7:.1f} {y1+5:.1f}Z"/>')
    elif group:
        sx, end = group[0]
        out.append(f'<path d="M{sx} {end}c1 9 11 11 7 23c1-9-4-11-7-13Z"/>')

def make(path, title, voices, per_page, gap, first, systems_gap):
    global out
    pages, systems = [], []
    for page in range(8 // per_page):
        out = [f'<rect width="{W}" height="{H}" fill="#fff"/>']
        if page == 0:
            text(W / 2, 92, 40, 'Ode to Joy', 'middle')
            text(W / 2, 124, 19, 'from Symphony No. 9 · easy arrangement', 'middle', 'fill="#333"')
            text(925, 160, 18, 'Ludwig van Beethoven', 'end')
            text(75, 160, 18, title)
        for s in range(per_page):
            number = (page * per_page + s) * 4
            top = (first if page == 0 else 110) + s * systems_gap
            left, right = 75, 925
            start = left + (78 if number == 0 else 42)
            xs = [left] + [start + (right - start) * i / 4 for i in range(1, 5)]
            bottom = top + gap * (len(voices) - 1) + 4 * S
            for v, (notes, bass) in enumerate(voices):
                y = top + v * gap
                for i in range(5): line(left, y + i * S, right, y + i * S, 1.1)
                clef(left + 10, y, bass)
                if number == 0:
                    for digit, dy in (('4', 19), ('4', 39)): text(left + 55, y + dy, 27, digit, 'middle', 'font-weight="bold"')
                for i in range(4): bar(notes[number + i], start if i == 0 else xs[i], xs[i + 1] - (start if i == 0 else xs[i]), y, bass)
            for x in ([left] if len(voices) > 1 else []) + xs[1:]: line(x, top - .5, x, bottom + .5, 1.5)
            if number: text(left, top - 10, 15, str(number + 1))
            else: text(left, top - 34, 20, 'Allegro assai', style='font-weight="bold"')
            if number == 28:
                line(right - 7, top - .5, right - 7, bottom + .5, 1.5); line(right - 1, top - .5, right - 1, bottom + .5, 5)
            systems.append({'page': page, 'staves': [{'top': top + v * gap, 'bot': top + v * gap + 4 * S} for v in range(len(voices))],
                            'xs': [round(x, 1) for x in xs], 'nums': {}, 'rests': []})
        pages.append(''.join(out))
    files = []
    for body in pages:
        f = tempfile.NamedTemporaryFile('w', suffix='.svg', delete=False)
        f.write(f'<svg xmlns="http://www.w3.org/2000/svg" width="595pt" height="841.3pt" viewBox="0 0 {W} {H}">{body}</svg>'); f.close()
        files.append(f.name)
    subprocess.run(['rsvg-convert', '-f', 'pdf', *files, '-o', path], check=True)
    return {'systems': systems}

full = make('assets/demo/score.pdf', 'Full score', [(MELODY, False), (BASS, True)], 4, 95, 235, 290)
violin = make('assets/demo/violin1.pdf', 'Violin I', [(MELODY, False)], 8, 0, 230, 142)

maestro = {'id': 'sample', 'name': 'Maestro', 'chair': 'conductor', 'section': 'conductor'}
marks = {}
def mark(part, bars, number, at, dy, type, value, color, size=10, to=None, audience='all'):
    """Above bar [number], a share [at] of its width from the left; dy from the top line. [to]: (bar, share) where a slur ends."""
    def point(n, share):
        s = bars['systems'][(n - 1) // 4]; i = (n - 1) % 4
        begin = s['xs'][0] + (78 if n == 1 else 42) if i == 0 else s['xs'][i]
        return [round(begin + (s['xs'][i + 1] - begin) * share, 1), s['staves'][0]['top'] + dy]
    id = f'sample{len(marks) + 1}'
    marks[id] = {'id': id, 'pieceId': 'ode', 'partId': part, 'page': bars['systems'][(number - 1) // 4]['page'], 'type': type,
                 'pts': [point(number, at)] + ([point(*to)] if to else []), 'size': size, 'value': value, 'color': color, 'audience': audience, 'at': len(marks) + 1, 'by': maestro}
RED, BLUE, GREEN = '#d11f3a', '#1f4fd1', '#13803c'
mark('score', full, 1, .1, 62, 'dynamic', 'p', RED)
for i, sign in enumerate(['downbow', 'upbow', 'downbow', 'upbow']): mark('score', full, 1, .12 + i * .235, -13, 'glyph', sign, BLUE, audience='strings')
mark('score', full, 5, .12, -12, 'slur', 'above', BLUE, to=(6, .85), audience='strings')
mark('score', full, 9, .2, -16, 'text', 'legato', GREEN, 17)
mark('score', full, 12, .1, 76, 'cresc', '', RED, to=(12, .95))
mark('score', full, 13, .1, 62, 'dynamic', 'f', RED)
mark('score', full, 17, .1, 62, 'dynamic', 'ff', RED)

parts = [{'id': 'score', 'kind': 'score', 'fileId': 'sample-score', 'fileName': 'score.pdf', 'bars': full},
         {'id': 'violin1', 'kind': 'violin1', 'fileId': 'sample-violin1', 'fileName': 'violin1.pdf', 'bars': violin}]
state = {'rev': 0, 'call': None, 'marks': marks, 'pieces': [
    {'id': 'ode', 'kind': 'piece', 'title': 'Ode to Joy', 'composer': 'Ludwig van Beethoven', 'minutes': 3, 'parts': parts},
    {'id': 'break', 'kind': 'break', 'title': 'Interval', 'composer': '', 'minutes': 15, 'parts': []}]}
json.dump(state, open('assets/demo/state.json', 'w'), separators=(',', ':'))
