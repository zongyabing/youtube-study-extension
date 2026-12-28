"""Check the original v0.8.7 browser extension, independent of the native helper."""
from pathlib import Path, PurePosixPath
import argparse
import hashlib
import zipfile
import json
import sys

ROOT = Path(__file__).resolve().parent
ARCHIVE = ROOT / "youtube-study-extension-0.8.7.zip"
EXPECTED = "a549d45669fdbd2b15e400f1a539fb7840e3da85900d28be9de50b48e2153697"

def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--restore-audio",action="store_true",help="Restore only missing MP3 files")
    args = cli.parse_args()
    if hashlib.sha256(ARCHIVE.read_bytes()).hexdigest() != EXPECTED:
        sys.exit("The original v0.8.7 archive has changed.")
    errors, count, audio = [], 0, 0
    with zipfile.ZipFile(ARCHIVE) as archive:
        for entry in archive.namelist():
            if not entry.startswith("youtube-study-extension/") or entry.endswith("/"):
                continue
            rel = PurePosixPath(entry).relative_to("youtube-study-extension")
            path = ROOT / rel
            count += 1
            if ROOT not in path.resolve().parents:
                sys.exit("Refusing path outside the project")
            data = archive.read(entry)
            if rel.parent == PurePosixPath("audio/eudic") and rel.suffix == ".mp3":
                audio += 1
                if args.restore_audio and not path.exists():
                    path.parent.mkdir(parents=True,exist_ok=True)
                    with path.open("xb") as file:
                        file.write(data)
            if not path.is_file() or path.read_bytes() != data:
                errors.append(str(rel))
    if errors:
        sys.exit(f"{len(errors)} missing or changed files: {errors[:8]}")
    if count != 194 or audio != 173 or json.loads((ROOT/"manifest.json").read_text())["version"]!="0.8.7":
        sys.exit("Unexpected extension version or file count")
    print(f"OK: v0.8.7, {count} matching files, including {audio} dictionary recordings.")

if __name__ == "__main__":
    main()
