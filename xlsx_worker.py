import json
import sys
from pathlib import Path

from openpyxl import load_workbook


LANGUAGES = ["EN", "ID", "JA", "KO", "TH", "VI", "PT-BR", "RU", "TR", "HI", "BN", "ZH-CN", "EN_SS", "DE_SS"]
SOURCE_HEADERS = {"SOURCE", "TEXT", "STRING", "STRINGS", "ORIGINAL", "CONTENT", "COPY"}


def normalize(value):
    return str(value or "").strip()


def upper(value):
    return normalize(value).upper()


def extract(input_path, string_count, source_language, target_language):
    wb = load_workbook(input_path)
    ws = wb.active
    max_col = max(ws.max_column, 1)
    max_row = max(ws.max_row, 1)
    headers = [normalize(ws.cell(row=1, column=col).value) for col in range(1, max_col + 1)]
    upper_headers = [header.upper() for header in headers]
    has_header = any(header in LANGUAGES or header in SOURCE_HEADERS for header in upper_headers)

    source_col = find_source_col(ws, upper_headers, has_header, source_language)
    target_col = find_target_col(headers, upper_headers, has_header, target_language)

    start_row = 2 if has_header else 1
    rows = []
    for row_idx in range(start_row, max_row + 1):
        value = ws.cell(row=row_idx, column=source_col).value
        if isinstance(value, str) and value.strip():
            rows.append({"row": row_idx, "text": value})
        elif value is not None and str(value).strip():
            rows.append({"row": row_idx, "text": str(value)})
        if len(rows) >= string_count:
            break

    print(
        json.dumps(
            {
                "sheet": ws.title,
                "sourceCol": source_col,
                "targetCol": target_col,
                "hasHeader": has_header,
                "rows": rows,
            },
            ensure_ascii=False,
        )
    )


def find_source_col(ws, upper_headers, has_header, source_language):
    source = upper(source_language)
    if has_header and source in upper_headers:
        return upper_headers.index(source) + 1

    if has_header:
        for candidate in SOURCE_HEADERS:
            if candidate in upper_headers:
                return upper_headers.index(candidate) + 1

    start_row = 2 if has_header else 1
    best_col = 1
    best_count = -1
    for col in range(1, ws.max_column + 1):
        count = 0
        for row in range(start_row, ws.max_row + 1):
            value = ws.cell(row=row, column=col).value
            if isinstance(value, str) and value.strip():
                count += 1
        if count > best_count:
            best_col = col
            best_count = count
    return best_col


def find_target_col(headers, upper_headers, has_header, target_language):
    target = upper(target_language)
    if has_header and target in upper_headers:
        return upper_headers.index(target) + 1
    return len(headers) + 1


def apply_translations(input_path, apply_path, output_path):
    wb = load_workbook(input_path)
    with open(apply_path, "r", encoding="utf-8") as file:
        payload = json.load(file)

    ws = wb[payload["sheet"]]
    target_col = int(payload["targetCol"])

    if payload.get("hasHeader"):
        ws.cell(row=1, column=target_col).value = payload["targetLanguage"]

    for item in payload["translations"]:
        ws.cell(row=int(item["row"]), column=target_col).value = item["text"]

    Path(output_path).parent.mkdir(parents=True, exist_ok=True)
    wb.save(output_path)
    print(json.dumps({"ok": True}, ensure_ascii=False))


def main():
    command = sys.argv[1]
    if command == "extract":
        extract(sys.argv[2], int(sys.argv[3]), sys.argv[4], sys.argv[5])
        return
    if command == "apply":
        apply_translations(sys.argv[2], sys.argv[3], sys.argv[4])
        return
    raise ValueError(f"Unknown command: {command}")


if __name__ == "__main__":
    main()
