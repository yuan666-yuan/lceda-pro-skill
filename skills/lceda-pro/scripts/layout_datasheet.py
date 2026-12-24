"""Extract page-cited candidate layout text from a local datasheet PDF."""

import argparse
import json
from pathlib import Path
import re


HEADINGS = re.compile(
    r"(?im)^\s*(?:\d+(?:\.\d+)*\s*)?(?:pcb\s+|board\s+)?"
    r"(?:layout(?:\s+(?:guidelines?|guide|examples?|recommendations?))?"
    r"|布[局线](?:指南|建议|示例)|PCB布局)\s*[:：]?\s*$"
)
TOPICS = {
    "placement": re.compile(r"close|adjacent|place|kelvin|靠近|紧靠|远离|开尔文", re.I),
    "switch_loop": re.compile(r"loop|short|wide|switch node|feedback|短|回路|反馈|开关节点", re.I),
    "layers": re.compile(r"layer|ground plane|return|via|thermal|层|地平面|回流|过孔|散热", re.I),
}


def extract(pages):
    candidates = []
    identified = []
    for page, text in enumerate(pages, start=1):
        headings = list(HEADINGS.finditer(text))
        if headings:
            identified.append(page)
        for heading in headings:
            end = next((other.start() for other in headings if other.start() > heading.start()), len(text))
            body = text[heading.end():end].strip()
            paragraphs = re.split(r"\n\s*\n|\n\s*[•●▪]|(?<=[。.!?])\s+(?=[A-Z\u4e00-\u9fff])", body)
            for paragraph in paragraphs:
                quote = " ".join(paragraph.split()).lstrip("•●▪").strip()
                topics = [topic for topic, pattern in TOPICS.items() if pattern.search(quote)]
                if len(quote) >= 12 and topics:
                    candidates.append({"pdf_page": page, "excerpt": quote, "topics": topics})
    return {
        "status": "review_candidates" if candidates else "manual_review",
        "heading_pages": identified, "candidates": candidates,
        "pages_without_extracted_text": [page for page, text in enumerate(pages, start=1) if not text.strip()],
        "notes": [
            "Pages are one-based PDF positions. Cross-check printed page numbers and diagrams.",
            "Candidate text needs verification against the original section and adjacent pages.",
            "Capture numeric limits separately and attribute project defaults separately from manufacturer limits.",
        ],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("datasheet", type=Path)
    parser.add_argument("--doc-number")
    parser.add_argument("--doc-version")
    parser.add_argument("--source-url")
    args = parser.parse_args()
    try:
        from pypdf import PdfReader
    except ImportError:
        parser.exit(2, "PDF extraction requires pypdf. Use manual PDF review when it is unavailable.\n")
    try:
        with args.datasheet.open("rb") as stream:
            pages = [(page.extract_text() or "") for page in PdfReader(stream).pages]
        report = extract(pages)
    except (OSError, ValueError, RuntimeError) as error:
        parser.exit(2, "{}\n".format(error))
    print(json.dumps({
        "document": args.datasheet.name, "document_number": args.doc_number,
        "document_version": args.doc_version, "source_url": args.source_url, **report,
    }, ensure_ascii=True, indent=2))


if __name__ == "__main__":
    main()
