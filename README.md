# Golden Snapshot — Curiosity Journal edition (1080×1920 portrait LED touch)

The Golden Snapshot KV (`../Claude`), with a framed photo result and photo strip printing. Static HTML/CSS/JS with no build step.

## Run
```bash
python3 print_server.py
```
Open http://localhost:5176. PRINT opens the **browser print dialog** with the 4R photo sheet. `print_server.py` is still needed for the photo cutout (`/cutout`); without it the original camera photo is kept. Options: `--printer NAME`, `--port`, `--dry-run`.

The server listens on 127.0.0.1 only. The camera works only on `localhost` or `https`.

**macOS kiosk:** double-click `start-kiosk.command`. It starts `print_server.py` and opens Chrome full-screen (kiosk) in its own profile (`~/.golden-snapshot-kiosk`). Quit with Cmd+Q.

**Printer:** set the booth printer as the system default and load **4R** (10 × 15 cm) photo paper. The print uses page size `EPKG` (Epson 10 × 15 cm with margins) at 300 ppi, so the photos print at their true 35 × 45 mm. Another printer model may name 4R differently: change `LP_OPTIONS` in `print_server.py` (see `lpoptions -p PRINTER -l`).

## Flow
Welcome → Consent → Ready → Capture → Result → QR → Welcome.

- **Capture**: opens the camera by itself (no START CAMERA button): loading → live preview → countdown → flash → Result. The viewfinder has the photo ratio 3.5 × 4.5. Add `?camera=dummy` to the URL to always use the placeholder photo.
- **Result**: the photo alone with the gold and leaf frame, at the same place and size as the camera box (608 × 782).
- **PRINT**: opens the browser print dialog with photo strips on one 4R sheet (4 photos of 35 × 45 mm side by side per strip, no gold line or leaves), then goes to the QR screen. Two strips fill the sheet; cut along the thin grey line in the middle (strip about 152 × 51 mm).
- **QR**: goes back to Welcome automatically. FINISH works at any time. The QR image is still a placeholder.

## Photo background
After the shutter, the app sends the camera photo to `print_server.py`, which runs `./cutout` (Apple Vision, macOS 12+, offline) and returns the guest on `assets/img/photo_bg.png` for the Result screen (with the top leaf) and on `assets/img/photo_bg_print.png` for the print (no leaf). Both are the approved blue and yellow background with the person removed, used for every guest. To change it, replace both files (3.5 × 4.5 ratio, for example 1216 × 1564). The live preview still shows the real background. If nobody is found, or the tool fails or takes over 6 s, the original photo is used. Temporary photos are deleted at once.

Rebuild `cutout` after you change `cutout.swift`:
```bash
for a in arm64 x86_64; do swiftc -O -target $a-apple-macos12 cutout.swift -o /tmp/cutout_$a; done; lipo -create /tmp/cutout_arm64 /tmp/cutout_x86_64 -output cutout
```

**Frame:** `assets/img/photo_frame.png` (1216 × 1564, transparent: gold line and bottom leaf) goes on top of the photo on the Result screen. The print has no frame: no gold line and no leaves. The top leaf is part of `photo_bg.png`, so it stays behind the guest's head. The live preview shows the plain camera, no frame. The leaves and the line come from the designer's 9:16 empty frame, with only the straight side lines shortened to fit 3.5 × 4.5. TEST PRINT prints the sample photo.

## Hidden settings
On Welcome, tap empty space (not a button) 3 times within 1.5 s. Enter the PIN (default **1234**).

| Setting | Default | Range |
|---|---|---|
| Print photos (on one 4R) | 4 | 4 or 8 |
| Countdown | 3 s | 1–10 s |
| Idle back to home | 45 s | 15–300 s |
| QR screen timer | 30 s | 10–120 s |
| Sound volume | 70 | 0–100 (0 = mute) |
| PIN | 1234 | 4 digits |

**Print (Esc):** press Esc anywhere to open print calibration: photo count (4 or 8, default 4) and width scale (80–120%, default 100%). Esc again or SAVE & CLOSE stores it in `localStorage`. TEST PRINT prints the sample sheet.

Steppers apply at once. SAVE & CLOSE stores everything in this browser's `localStorage`, so it survives a restart of the same Chrome profile. DEFAULTS restores the table above, including PIN 1234. TEST PRINT prints the current sheet.

## Notes
- After you change `app.js` or `style.css`, raise `?v=` in `index.html` so the kiosk browser does not keep an old cached copy.
- Failed image loads are retried automatically (the local server sometimes resets a connection).
- `assets/fonts/IQOSSans-*.otf` are copied from the designer's machine. Check the font license before you deploy on a public kiosk.
- Headlines are images built from the letters in `../02_display_titles` (the headline font file is not available). The letter J was drawn to match; replace it if the designer supplies the font.
- `photo_placeholder.png` is the sample photo on a blue and gold background. Real camera photos get the same background automatically, see "Photo background".
