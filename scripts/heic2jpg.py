"""Fallback image converter for iPhone HEIC files: python3 heic2jpg.py in.heic out.jpg
Needs: pip install pillow pillow-heif"""
import sys
from PIL import Image, ImageOps
try:
    import pillow_heif
    pillow_heif.register_heif_opener()
except ImportError:
    pass
src, dst = sys.argv[1], sys.argv[2]
im = ImageOps.exif_transpose(Image.open(src)).convert("RGB")
im.thumbnail((1440, 2560))
im.save(dst, "JPEG", quality=90)
