import base64
import binascii

from fastapi import HTTPException


def decode_scan(encoded):
    """Validate the supported paper document envelope before storing it."""
    try:
        content = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(400, "Пошкоджений файл скану") from None
    if len(content) > 10 * 1024 * 1024:
        raise HTTPException(413, "Максимальний розмір скану — 10 МБ")
    if content.startswith(b"%PDF-") and b"%%EOF" in content[-1024:]:
        return content, "application/pdf"
    if content.startswith(bytes.fromhex("ffd8ff")) and content.endswith(
        bytes.fromhex("ffd9")
    ):
        return content, "image/jpeg"
    raise HTTPException(400, "Оберіть скан у форматі PDF або JPEG")
