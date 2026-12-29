import json
import re
from pathlib import Path

BASE_DIR = Path(r"c:\Users\user\OneDrive\桌面\妍\稅法")
MD_PATH = BASE_DIR / "1_109.md"
OUT_JS_PATH = BASE_DIR / "questions.js"


def parse_markdown_questions(text: str):
    lines = text.splitlines()
    title = "所得稅法課後評量"
    questions = []
    current = None

    header_re = re.compile(r"^#\s+(.+)$")
    q_re = re.compile(r"^(\d+)\.\s+(.+)$")
    opt_re = re.compile(r"^\(([A-D])\)\s*(.+)$")
    ans_re = re.compile(r"^\(R\)\s*(.+)$")
    ex_re = re.compile(r"^\(EX\)\s*(.*)$")
    source_re = re.compile(r"（(\d{2,3})\s*([^）]+)）\s*$")

    def finalize(item):
        if not item:
            return
        stem = item["stem"].strip()
        year = ""
        exam = ""
        source_raw = ""
        m = source_re.search(stem)
        if m:
            year = m.group(1).strip()
            exam = m.group(2).strip()
            source_raw = f"{year} {exam}"
            stem = stem[: m.start()].strip()

        raw_ans = item["raw_answer"].strip()
        answer_note = ""
        note_match = re.search(r"（註：(.+?)）", raw_ans)
        if note_match:
            answer_note = note_match.group(1).strip()
            base_ans = raw_ans[: note_match.start()].strip()
        else:
            base_ans = raw_ans

        # Detect single or multiple accepted answers (e.g., Q75: 答 B 或 D 者均給分)
        accepted = []
        multi_match = re.search(r"答\s*([A-D](?:\s*[或、,]\s*[A-D])+)", answer_note)
        if multi_match:
            accepted = re.findall(r"[A-D]", multi_match.group(1))
        else:
            accepted = re.findall(r"[A-D]", base_ans)

        # Deduplicate preserving order
        seen = set()
        accepted_unique = []
        for letter in accepted:
            if letter not in seen:
                seen.add(letter)
                accepted_unique.append(letter)

        # Categorize exam group for cleaner filtering
        exam_group = exam
        if exam.startswith("地特"):
            exam_group = "地方特考"
        elif exam.startswith("身特"):
            exam_group = "身心障礙特考"
        elif exam.startswith("原特"):
            exam_group = "原住民族特考"
        elif exam.startswith("高考"):
            exam_group = "高考三級"

        questions.append(
            {
                "id": item["id"],
                "stem": stem,
                "options": item["options"],
                "answers": accepted_unique,
                "answerNote": answer_note,
                "explanation": item["explanation"].strip(),
                "year": year,
                "exam": exam,
                "examGroup": exam_group,
                "source": source_raw,
            }
        )

    for raw_line in lines:
        line = raw_line.strip()
        if not line:
            continue

        hm = header_re.match(line)
        if hm and not current:
            title = hm.group(1).strip()
            continue

        qm = q_re.match(line)
        if qm:
            finalize(current)
            current = {
                "id": int(qm.group(1)),
                "stem": qm.group(2).strip(),
                "options": {},
                "raw_answer": "",
                "explanation": "",
            }
            continue

        if not current:
            continue

        om = opt_re.match(line)
        if om:
            current["options"][om.group(1)] = om.group(2).strip()
            continue

        am = ans_re.match(line)
        if am:
            current["raw_answer"] = am.group(1).strip()
            continue

        em = ex_re.match(line)
        if em:
            current["explanation"] = em.group(1).strip()
            continue

        # Fallback: append continuation line to explanation or stem
        if current["raw_answer"]:
            current["explanation"] = (current["explanation"] + "\n" + line).strip()
        elif not current["options"]:
            current["stem"] += "\n" + line

    finalize(current)
    return title, questions


def main():
    text = MD_PATH.read_text(encoding="utf-8")
    title, questions = parse_markdown_questions(text)

    assert len(questions) == 109, f"Expected 109 questions, got {len(questions)}"
    for idx, q in enumerate(questions, start=1):
        assert q["id"] == idx, f"ID mismatch at {idx}: {q['id']}"
        assert q["stem"], f"Empty stem at Q{idx}"
        assert set(q["options"].keys()) == {"A", "B", "C", "D"}, f"Missing options at Q{idx}"
        assert q["answers"] and all(a in "ABCD" for a in q["answers"]), f"Bad answer at Q{idx}: {q['answers']}"

    years = sorted({q["year"] for q in questions if q["year"]}, reverse=True)
    exams = sorted({q["examGroup"] for q in questions if q["examGroup"]})
    multi_ans = [q for q in questions if len(q["answers"]) > 1 or q["answerNote"]]

    payload = {
        "title": title,
        "sourceFile": MD_PATH.name,
        "totalCount": len(questions),
        "questions": questions,
    }

    js_content = (
        "// Auto-generated from 1_109.md via build_questions.py\n"
        "window.TAX_QUIZ_DATA = "
        + json.dumps(payload, ensure_ascii=False, indent=2)
        + ";\n"
    )
    OUT_JS_PATH.write_text(js_content, encoding="utf-8")

    print(f"Title: {title}")
    print(f"Parsed questions: {len(questions)}")
    print(f"Years: {years}")
    print(f"Exam groups: {exams}")
    print(f"Special answer notes ({len(multi_ans)}):")
    for q in multi_ans:
        print(f"  Q{q['id']}: answers={q['answers']}, note={q['answerNote']}")


if __name__ == "__main__":
    main()
