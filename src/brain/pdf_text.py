"""Texto de um PDF: lê o arquivo na entrada padrão e escreve o texto na saída padrão.

Roda como processo à parte (`attachments.extract_pdf`), com memória e tempo limitados: um PDF
malicioso ou quebrado derruba só este processo, nunca o servidor.
"""

from __future__ import annotations

import contextlib
import sys
from io import BytesIO

MAX_MEMORY = 768 * 1024 * 1024


def main(max_chars: int) -> int:
    with contextlib.suppress(ImportError, ValueError, OSError):  # Windows não tem `resource`
        import resource

        resource.setrlimit(resource.RLIMIT_AS, (MAX_MEMORY, MAX_MEMORY))
    from pypdf import PdfReader

    reader = PdfReader(BytesIO(sys.stdin.buffer.read()))
    size = 0
    for page in reader.pages:
        text = page.extract_text().strip()
        if not text:
            continue
        sys.stdout.buffer.write((text + "\n\n").encode("utf-8", "replace"))
        size += len(text)
        if size > max_chars:
            break
    return 0


if __name__ == "__main__":
    sys.exit(main(int(sys.argv[1])))
