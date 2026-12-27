"""Conteúdo de um PDF: lê o arquivo na entrada padrão e escreve um JSON na saída padrão.

Roda como processo à parte (`attachments.extract_pdf`), com memória e tempo limitados: um PDF
malicioso ou quebrado derruba só este processo, nunca o servidor.

O JSON tem `text` (vazio se nenhuma página tem texto) e `images` (`page`, `mime`, `data` em
base64), as páginas digitalizadas. Nada some calado: página sem texto e corte por tamanho viram
um aviso entre colchetes no próprio texto.
"""

from __future__ import annotations

import base64
import contextlib
import json
import re
import struct
import sys
import textwrap
import zlib
from io import BytesIO
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from pypdf import PageObject, PdfReader

MAX_MEMORY = 768 * 1024 * 1024
MAX_IMAGE_BYTES = 5_000_000
MAX_IMAGES_BYTES = 7_000_000
MAX_FIELD_CHARS = 500
MAX_FORM_CHARS = 20_000
# Página com imagem deste tamanho e pouco texto é um papel escaneado com carimbo ou assinatura.
SCAN_PIXELS = 400_000
SCAN_TEXT_CHARS = 200
# Canais do espaço de cor -> tipo de cor do PNG.
PNG_COLOR = {"/DeviceGray": 0, "/DeviceRGB": 2}


def page_text(page: PageObject) -> str:
    """Texto com as colunas alinhadas: na extração corrida, célula vazia some e a tabela mente."""
    plain = page.extract_text().strip()
    try:
        layout = page.extract_text(extraction_mode="layout")
    except Exception:  # o modo de layout do pypdf não aguenta toda fonte
        return plain
    # Ele também pula texto girado: só vale se não perdeu nada.
    if len(re.findall(r"\w", layout)) < len(re.findall(r"\w", plain)):
        return plain
    return re.sub(r"\n\s*\n+", "\n\n", textwrap.dedent(layout)).strip()


def form_fields(reader: PdfReader) -> str:
    """Campos preenchidos: o valor deles não faz parte do texto das páginas."""
    try:
        fields = reader.get_fields() or {}
    except Exception:  # formulário malformado não impede ler as páginas
        return "[O formulário deste PDF não pôde ser lido.]\n\n"
    lines, size = ["[Campos preenchidos no formulário]"], 0
    for name, field in fields.items():
        value = field.get("/V")
        if value in (None, "", "/Off"):
            continue
        # Vários campos podem apontar para o mesmo texto enorme: sem teto, 3 MB viram centenas.
        line = f"{str(name)[:MAX_FIELD_CHARS]}: {str(value)[:MAX_FIELD_CHARS]}"
        size += len(line)
        if size > MAX_FORM_CHARS:
            lines.append("[Formulário cortado aqui: tem campos demais.]")
            break
        cut = len(str(value)) > MAX_FIELD_CHARS
        lines.append(f"{line} [valor cortado]" if cut else line)
    return "\n".join([*lines, "", ""]) if len(lines) > 1 else ""


def _png(width: int, height: int, bits: int, color: int, pixels: bytes) -> bytes:
    def chunk(kind: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
        )

    row = (width * bits * (3 if color == 2 else 1) + 7) // 8
    if len(pixels) < row * height:
        raise ValueError
    lines = b"".join(b"\0" + pixels[y * row : (y + 1) * row] for y in range(height))
    head = struct.pack(">IIBBBBB", width, height, bits, color, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", head)
        + chunk(b"IDAT", zlib.compress(lines))
        + chunk(b"IEND", b"")
    )


def _images(holder: Any, depth: int = 1) -> list[Any]:
    """Imagens da página, também as embrulhadas num Form XObject, como alguns scanners fazem."""
    resources: Any = holder.get("/Resources")
    objects: Any = resources.get_object().get("/XObject") if resources else None
    out = []
    for item in [o.get_object() for o in objects.get_object().values()] if objects else []:
        if item.get("/Subtype") == "/Image":
            out.append(item)
        elif item.get("/Subtype") == "/Form" and depth:
            out += _images(item, depth - 1)
    return out


def _pixels(image: Any) -> int:
    return int(image.get("/Width", 0)) * int(image.get("/Height", 0))


def page_image(page: PageObject) -> tuple[int, tuple[str, bytes] | None]:
    """(pixels da maior imagem, ou 0; ela em JPEG ou PNG, se der para tirar sem converter)."""
    images = _images(page)
    if not images:
        return 0, None
    image = max(images, key=_pixels)
    pixels = max(1, _pixels(image))
    filters = image.get("/Filter") or []
    names = [str(f) for f in (filters if isinstance(filters, list) else [filters])]
    try:
        if names == ["/DCTDecode"]:
            return pixels, ("image/jpeg", bytes(image._data))
        color = PNG_COLOR.get(str(image.get("/ColorSpace")))
        bits = int(image.get("/BitsPerComponent", 0))
        packed = {"/DCTDecode", "/JPXDecode", "/CCITTFaxDecode", "/JBIG2Decode"}
        if color is None or bits not in (1, 8) or packed & set(names):
            return pixels, None
        size = int(image["/Width"]), int(image["/Height"])
        return pixels, ("image/png", _png(*size, bits, color, image.get_data()))
    except Exception:  # imagem quebrada: a página vira aviso, o resto do PDF continua
        return pixels, None


def read(data: bytes, max_chars: int, max_images: int) -> dict[str, Any]:
    from pypdf import PdfReader

    reader = PdfReader(BytesIO(data))
    total = len(reader.pages)
    out = [form_fields(reader)]
    size, has_text = len(out[0]), bool(out[0])
    images: list[dict[str, Any]] = []
    room = MAX_IMAGES_BYTES
    for number, page in enumerate(reader.pages, 1):
        where = f"Página {number} de {total}"
        text = page_text(page)
        if text:
            has_text = True
            if size + len(text) > max_chars:
                read_until = f"o texto vai só até a página {number} de {total}"
                out.append(f"[{where}]\n{text[: max(0, max_chars - size)]}\n")
                out.append(f"[Arquivo cortado aqui: passou do limite de tamanho; {read_until}.]")
                break
            # Uma página só dispensa o rótulo.
            out.append(f"[{where}]\n{text}\n\n" if total > 1 else text)
            size += len(text)
            if len(text) > SCAN_TEXT_CHARS:
                continue
        pixels, image = page_image(page)
        if text and pixels < SCAN_PIXELS:
            continue
        if text and total == 1:
            out.append("\n\n")
        if not pixels:
            out.append(f"[{where}: sem texto.]\n\n")
        elif image and len(images) < max_images and len(image[1]) <= min(room, MAX_IMAGE_BYTES):
            room -= len(image[1])
            encoded = base64.b64encode(image[1]).decode()
            images.append({"page": number, "mime": image[0], "data": encoded})
            out.append(f"[{where}: digitalizada, vai como imagem junto deste arquivo.]\n\n")
        else:
            out.append(f"[{where}: digitalizada, NÃO FOI LIDA. Peça a página como imagem.]\n\n")
        size += len(out[-1])
        if size > max_chars:
            out.append(f"[Arquivo cortado aqui: lido só até a página {number} de {total}.]")
            break
    return {"text": "".join(out).strip() if has_text or images else "", "images": images}


def main(max_chars: int, max_images: int) -> int:
    with contextlib.suppress(ImportError, ValueError, OSError):  # Windows não tem `resource`
        import resource

        resource.setrlimit(resource.RLIMIT_AS, (MAX_MEMORY, MAX_MEMORY))
    content = read(sys.stdin.buffer.read(), max_chars, max_images)
    # ASCII: um caractere inválido do PDF vira escape em vez de derrubar a escrita.
    sys.stdout.write(json.dumps(content))
    return 0


if __name__ == "__main__":
    sys.exit(main(int(sys.argv[1]), int(sys.argv[2])))
