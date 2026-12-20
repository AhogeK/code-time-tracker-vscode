#!/usr/bin/env bash
set -euo pipefail
# Regenerate assets/readme/hero.png from assets/readme/hero.svg and refresh the lock
# file that the local gate uses to prove the rendered hero matches its source.
cd "$(dirname "$0")/.."

svg="assets/readme/hero.svg"
png="assets/readme/hero.png"
lock="assets/readme/hero.lock"

renderer=""
for candidate in \
	"${HERO_RENDERER:-}" \
	"$(command -v rsvg-convert || true)" \
	"$(command -v resvg || true)" \
	"$(command -v magick || true)" \
	"$(command -v inkscape || true)"; do
	if [[ -n "$candidate" ]]; then
		renderer="$candidate"
		break
	fi
done

if [[ -z "$renderer" ]]; then
	newest_chromium="$(ls -d "$HOME"/Library/Caches/ms-playwright/chromium-* 2>/dev/null | sort -V | tail -1)"
	for candidate in \
		"${newest_chromium:+$newest_chromium/chrome-mac-*/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing}" \
		"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"; do
		if [[ -x "$candidate" ]]; then
			renderer="$candidate"
			break
		fi
	done
fi

if [[ -z "$renderer" ]]; then
	echo "No SVG renderer found. Point HERO_RENDERER at rsvg-convert, resvg, magick, inkscape or a Chrome binary." >&2
	exit 1
fi

case "$(basename "$renderer")" in
	rsvg-convert)
		"$renderer" --width 2400 --height 640 "$svg" --output "$png"
		;;
	resvg)
		"$renderer" --width 2400 --height 640 "$svg" "$png"
		;;
	magick)
		"$renderer" -background none "$svg" -resize 2400x640\! "$png"
		;;
	inkscape)
		"$renderer" --export-type=png --export-filename="$png" --export-width=2400 "$svg"
		;;
	*)
		profile_dir="$(mktemp -d)"
		trap 'rm -rf "$profile_dir"' EXIT
		"$renderer" --headless --disable-gpu --hide-scrollbars --force-device-scale-factor=2 \
			--user-data-dir="$profile_dir" --window-size=1200,320 \
			--screenshot="$png" "file://$PWD/$svg" >/dev/null 2>&1
		;;
esac

dimensions="$(node -e '
const fs = require("fs");
const buffer = fs.readFileSync(process.argv[1]);
if (buffer.readUInt32BE(0) !== 0x89504e47) {
	console.log("not a png");
	process.exit(0);
}
console.log(buffer.readUInt32BE(16) + "x" + buffer.readUInt32BE(20));
' "$png")"
if [[ "$dimensions" != "2400x640" ]]; then
	echo "Rendered hero is ${dimensions}, expected 2400x640; the lock was not updated." >&2
	exit 1
fi

{
	printf 'svg %s\n' "$(shasum -a 256 "$svg" | awk '{print $1}')"
	printf 'png %s\n' "$(shasum -a 256 "$png" | awk '{print $1}')"
} > "$lock"

echo "hero.png regenerated; assets/readme/hero.lock updated."
