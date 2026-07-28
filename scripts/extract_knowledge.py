# Extract the HR Helpdesk source documents into structured markdown under
# data/knowledge/, preserving headings, Q&A structure, and tables so the RAG
# chunker can split on meaningful boundaries.
#
# Text-based sources (handled here directly):
#   - FAQS FINAL FILE.DOCX
#   - Most Highlighted HR Helpline Query 1.docx
#   - Most highlighted HR Helpline Query 2.docx
#   - HR Handbook.pdf                     (72pp, real text layer)
#
# Scanned/graphic sources (this script only RENDERS them to PNGs; the actual
# text is recovered by scripts/ocr-benefits.mjs using Gemini Vision):
#   - UBL Employee Benefits E Book - 12062026.pdf
#
# HR FAQs.pdf is intentionally skipped: it is a scanned copy of the same content
# already present, in editable form, in FAQS FINAL FILE.DOCX.
#
#   python scripts/extract_knowledge.py
#
import os
import re
import fitz  # PyMuPDF
from docx import Document
from docx.oxml.ns import qn

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "HR Helpdesk")
OUT = os.path.join(ROOT, "data", "knowledge")
IMG_DIR = os.path.join(ROOT, "data", "_benefits_pages")  # temp, consumed by OCR step

os.makedirs(OUT, exist_ok=True)
os.makedirs(IMG_DIR, exist_ok=True)


def clean(text: str) -> str:
    """Normalize whitespace and the stray cp1252 artifacts seen in the docs."""
    text = text.replace(" ", " ")
    # Collapse runs of blank-ish lines to at most one blank line.
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n[ \t]*\n[ \t]*(\n[ \t]*)+", "\n\n", text)
    return text.strip()


def cell_text(cell) -> str:
    return " ".join(p.text.strip() for p in cell.paragraphs if p.text.strip())


def table_to_md(table) -> str:
    rows = []
    for r in table.rows:
        cells = [cell_text(c).replace("|", "\\|") or " " for c in r.cells]
        rows.append(cells)
    if not rows:
        return ""
    width = max(len(r) for r in rows)
    rows = [r + [" "] * (width - len(r)) for r in rows]
    out = ["| " + " | ".join(rows[0]) + " |", "| " + " | ".join(["---"] * width) + " |"]
    for r in rows[1:]:
        out.append("| " + " | ".join(r) + " |")
    return "\n".join(out)


def heading_level(style_name: str):
    """Map a Word paragraph style to a markdown heading level, or None."""
    if not style_name:
        return None
    m = re.match(r"heading (\d)", style_name.strip().lower())
    if m:
        return min(int(m.group(1)), 4)
    if style_name.strip().lower() in ("title",):
        return 1
    return None


def docx_to_md(path: str) -> str:
    """Walk the document body in order so paragraphs and tables interleave."""
    doc = Document(path)
    body = doc.element.body
    # Index tables/paragraphs by their underlying XML element for in-order walk.
    para_map = {p._p: p for p in doc.paragraphs}
    table_map = {t._tbl: t for t in doc.tables}

    lines = []
    for child in body.iterchildren():
        if child.tag == qn("w:p"):
            p = para_map.get(child)
            if p is None:
                continue
            txt = p.text.strip()
            if not txt:
                continue
            lvl = heading_level(p.style.name if p.style else None)
            if lvl:
                lines.append("\n" + "#" * lvl + " " + txt + "\n")
            else:
                lines.append(txt)
        elif child.tag == qn("w:tbl"):
            t = table_map.get(child)
            if t is not None:
                md = table_to_md(t)
                if md:
                    lines.append("\n" + md + "\n")

    return clean("\n\n".join(lines))


def pdf_to_md(path: str) -> str:
    """Extract a text-layer PDF, using font size to recover heading structure."""
    doc = fitz.open(path)
    out = []
    # Establish the body font size as the most common rounded span size.
    from collections import Counter
    sizes = Counter()
    for page in doc:
        for block in page.get_text("dict")["blocks"]:
            for line in block.get("lines", []):
                for span in line.get("spans", []):
                    if span["text"].strip():
                        sizes[round(span["size"])] += len(span["text"])
    body_size = sizes.most_common(1)[0][0] if sizes else 11

    for page in doc:
        for block in page.get_text("dict")["blocks"]:
            for line in block.get("lines", []):
                spans = [s for s in line.get("spans", []) if s["text"].strip()]
                if not spans:
                    continue
                text = " ".join(s["text"].strip() for s in spans).strip()
                text = re.sub(r"\s+", " ", text)
                if not text:
                    continue
                size = max(round(s["size"]) for s in spans)
                bold = any("bold" in s["font"].lower() for s in spans)
                # A short, larger-or-bold line reads as a heading.
                if len(text) < 90 and (size >= body_size + 1 or (bold and size >= body_size)):
                    lvl = 2 if size >= body_size + 3 else 3
                    out.append(f"\n{'#' * lvl} {text}\n")
                else:
                    out.append(text)
    return clean("\n".join(out))


def render_pdf_pages(path: str, prefix: str) -> int:
    """Rasterize each page to a PNG for downstream Gemini-Vision OCR."""
    doc = fitz.open(path)
    zoom = 2.0  # ~144 dpi, enough for OCR while keeping payloads modest
    mat = fitz.Matrix(zoom, zoom)
    for i, page in enumerate(doc):
        pix = page.get_pixmap(matrix=mat)
        pix.save(os.path.join(IMG_DIR, f"{prefix}-{i:03d}.png"))
    return doc.page_count


DOCX_JOBS = [
    ("FAQS FINAL FILE.DOCX", "hr-faqs.md", "# UBL HR — Frequently Asked Questions\n"),
    ("Most Highlighted HR Helpline Query 1.docx", "hr-helpline-queries-1.md",
     "# Most Highlighted HR Helpline Queries (Set 1)\n"),
    ("Most highlighted HR Helpline Query 2.docx", "hr-helpline-queries-2.md",
     "# Most Highlighted HR Helpline Queries (Set 2)\n"),
]

if __name__ == "__main__":
    for src_name, out_name, header in DOCX_JOBS:
        md = docx_to_md(os.path.join(SRC, src_name))
        with open(os.path.join(OUT, out_name), "w", encoding="utf-8") as f:
            f.write(header + "\n" + md + "\n")
        print(f"  {out_name}: {len(md)} chars")

    hb = pdf_to_md(os.path.join(SRC, "HR Handbook.pdf"))
    with open(os.path.join(OUT, "hr-policy-manual.md"), "w", encoding="utf-8") as f:
        f.write("# UBL Human Resource Policy Manual\n\n" + hb + "\n")
    print(f"  hr-policy-manual.md: {len(hb)} chars")

    n = render_pdf_pages(
        os.path.join(SRC, "UBL Employee Benefits E Book - 12062026.pdf"), "benefits"
    )
    print(f"  rendered {n} Employee Benefits page(s) to data/_benefits_pages for OCR")
