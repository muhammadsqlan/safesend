from io import BytesIO
from pathlib import Path

from PIL import Image


ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "extension" / "icons" / "icon-128.png"
OUTPUT = ROOT / "native" / "safesend_windows" / "resources" / "safesend.ico"
SIZES = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]


def main() -> None:
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(SOURCE) as source:
        generated = BytesIO()
        source.convert("RGBA").save(generated, format="ICO", sizes=SIZES)
    content = generated.getvalue()
    if OUTPUT.exists() and OUTPUT.read_bytes() == content:
        print(f"Icon already current: {OUTPUT}")
        return
    OUTPUT.write_bytes(content)
    print(f"Created {OUTPUT}")


if __name__ == "__main__":
    main()
