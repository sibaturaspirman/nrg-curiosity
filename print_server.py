#!/usr/bin/env python3
"""Golden Snapshot local server: serves the app and prints without any print dialog.

    python3 print_server.py [--port 5176] [--printer NAME] [--dry-run]

GET  /...    static files from this folder (same as `python3 -m http.server`)
POST /print  body = one JPEG (the sheet of photo strips the app renders at 300 ppi); sent to the printer with `lp`.
POST /cutout body = one JPEG (the camera photo); returns it as a JPEG on assets/img/photo_bg.png (see cutout.swift).
POST /cutout/print  same, on assets/img/photo_bg_print.png (no leaf), for the paper.

Binds to 127.0.0.1 only: nothing outside this computer can print or read files.
--dry-run saves the sheet PDF to ./print-dry-run/ instead of printing (for testing without paper).
"""
import argparse
import functools
import http.server
import json
import os
import subprocess
import tempfile
import time

MAX_BYTES = 20 * 1024 * 1024  # a 300 ppi sheet is ~1-5 MB
PPI = 300                      # the app draws the photos at 300 ppi
PAGE_PT = (288, 432)           # 4R = 4 x 6 in portrait, in points (1/72 in)
# Epson L3110 PPD: EPKG = 10 x 15 cm (4 x 6 in) with margins. The sheet goes as a PDF of exactly that page,
# with the image placed at its true size: CUPS scales a bare JPEG to fill the page, a PDF prints at 100%.
LP_OPTIONS = ['-o', 'PageSize=EPKG']
BACKDROPS = {'/cutout': 'assets/img/photo_bg.png', '/cutout/print': 'assets/img/photo_bg_print.png'}


def jpeg_size(data):
    """(width, height) from the JPEG's SOF marker."""
    i = 2
    while i + 9 < len(data):
        if data[i] != 0xFF:
            raise ValueError('bad JPEG')
        marker, length = data[i + 1], int.from_bytes(data[i + 2:i + 4], 'big')
        if marker in (0xC0, 0xC1, 0xC2):
            return int.from_bytes(data[i + 7:i + 9], 'big'), int.from_bytes(data[i + 5:i + 7], 'big')
        i += 2 + length
    raise ValueError('no JPEG size')


def sheet_pdf(jpeg):
    """One-page 4R PDF with the JPEG centred at PPI (true physical size)."""
    w, h = jpeg_size(jpeg)
    pw, ph = w * 72 / PPI, h * 72 / PPI
    if pw > PAGE_PT[0] or ph > PAGE_PT[1]:
        raise ValueError('sheet larger than 4R')
    x, y = (PAGE_PT[0] - pw) / 2, (PAGE_PT[1] - ph) / 2
    content = f'q {pw:.2f} 0 0 {ph:.2f} {x:.2f} {y:.2f} cm /Im Do Q'.encode()
    objs = [
        b'<< /Type /Catalog /Pages 2 0 R >>',
        b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        f'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {PAGE_PT[0]} {PAGE_PT[1]}] '
        f'/Resources << /XObject << /Im 4 0 R >> >> /Contents 5 0 R >>'.encode(),
        f'<< /Type /XObject /Subtype /Image /Width {w} /Height {h} /ColorSpace /DeviceRGB '
        f'/BitsPerComponent 8 /Filter /DCTDecode /Length {len(jpeg)} >>\nstream\n'.encode() + jpeg + b'\nendstream',
        f'<< /Length {len(content)} >>\nstream\n'.encode() + content + b'\nendstream',
    ]
    out, offsets = bytearray(b'%PDF-1.4\n'), []
    for n, body in enumerate(objs, 1):
        offsets.append(len(out))
        out += f'{n} 0 obj\n'.encode() + body + b'\nendobj\n'
    xref = len(out)
    out += f'xref\n0 {len(objs) + 1}\n0000000000 65535 f \n'.encode()
    out += b''.join(f'{o:010d} 00000 n \n'.encode() for o in offsets)
    out += f'trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n'.encode()
    return bytes(out)


class Handler(http.server.SimpleHTTPRequestHandler):
    printer = None
    dry_run = False

    def do_POST(self):
        if self.path != '/print' and self.path not in BACKDROPS:
            return self.send_error(404)
        try:
            size = int(self.headers.get('Content-Length', 0))
        except ValueError:
            size = 0
        if not 0 < size <= MAX_BYTES:
            return self.reply(413, ok=False, error='bad size')
        data = self.rfile.read(size)
        if not data.startswith(b'\xff\xd8'):
            return self.reply(415, ok=False, error='JPEG only')
        if self.path in BACKDROPS:
            return self.cutout(data, BACKDROPS[self.path])
        try:
            pdf = sheet_pdf(data)
        except ValueError as e:
            return self.reply(400, ok=False, error=str(e))

        if self.dry_run:
            os.makedirs('print-dry-run', exist_ok=True)
            path = os.path.join('print-dry-run', time.strftime('sheet-%Y%m%d-%H%M%S.pdf'))
            with open(path, 'wb') as f:
                f.write(pdf)
            return self.reply(200, ok=True, job='dry-run', file=path)

        with tempfile.NamedTemporaryFile(suffix='.pdf', delete=False) as f:
            f.write(pdf)
            path = f.name
        cmd = ['lp'] + (['-d', self.printer] if self.printer else []) + LP_OPTIONS + [path]
        try:
            out = subprocess.run(cmd, capture_output=True, text=True, timeout=20)
        except (OSError, subprocess.TimeoutExpired) as e:
            return self.reply(500, ok=False, error=str(e))
        finally:
            # lp copies the file into the CUPS spool, so the temp file can go now
            os.unlink(path)
        if out.returncode != 0:
            return self.reply(500, ok=False, error=out.stderr.strip())
        return self.reply(200, ok=True, job=out.stdout.strip())

    def cutout(self, photo, backdrop):
        # Guest photos: the temp folder is deleted as soon as the answer is ready
        with tempfile.TemporaryDirectory() as tmp:
            src, dst = os.path.join(tmp, 'in.jpg'), os.path.join(tmp, 'out.jpg')
            with open(src, 'wb') as f:
                f.write(photo)
            try:
                out = subprocess.run(['./cutout', src, backdrop, dst], capture_output=True, text=True, timeout=10)
            except (OSError, subprocess.TimeoutExpired) as e:
                return self.reply(500, ok=False, error=str(e))
            if out.returncode != 0:
                return self.reply(422 if out.returncode == 2 else 500, ok=False, error=out.stderr.strip())
            with open(dst, 'rb') as f:
                raw = f.read()
        self.send_response(200)
        self.send_header('Content-Type', 'image/jpeg')
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def reply(self, code, **body):
        raw = json.dumps(body).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=5176)
    ap.add_argument('--printer', help='CUPS printer name (default: the system default printer)')
    ap.add_argument('--dry-run', action='store_true')
    args = ap.parse_args()
    here = os.path.dirname(os.path.abspath(__file__))
    os.chdir(here)
    Handler.printer, Handler.dry_run = args.printer, args.dry_run
    server = http.server.ThreadingHTTPServer(('127.0.0.1', args.port), functools.partial(Handler, directory=here))
    print(f'Serving http://localhost:{args.port}  printer={args.printer or "default"}  dry_run={args.dry_run}', flush=True)
    server.serve_forever()


if __name__ == '__main__':
    main()
