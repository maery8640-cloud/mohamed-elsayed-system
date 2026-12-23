#!/usr/bin/env python3
import json, pathlib, re
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter

OUT = pathlib.Path.home() / "workspace/mohamed-elsayed-system/takeoff"
doc = json.loads((OUT / "takeoff.json").read_text())
HDR = PatternFill("solid", fgColor="1F4E79"); HFONT = Font(bold=True, color="FFFFFF", size=11)
SUB = PatternFill("solid", fgColor="D9E2F3"); TOT = PatternFill("solid", fgColor="FFF2CC")
REV = PatternFill("solid", fgColor="FCE4E4"); BOLD = Font(bold=True)
THIN = Border(*[Side(style="thin", color="B0B0B0")]*4)
WRAP = Alignment(wrap_text=True, vertical="center")
COLS = ["م", "العنصر", "الوصف", "العدد", "طول (م)", "عرض (م)", "ارتفاع (م)",
        "خرسانة (م³)", "عدد الشطر", "طول/محيط شطر (م)", "ارتفاع شطر (م)",
        "شطر (م²)", "مصدر اللوحة / ملاحظات", "مراجعة؟", "سبب المراجعة"]
WIDTHS = [5, 12, 52, 8, 10, 10, 10, 12, 10, 14, 12, 12, 42, 9, 42]

def sheet_name(name, used):
    n = re.sub(r"[\[\]:*?/\\]", "-", name)[:31].strip() or "شيت"
    base, i = n, 2
    while n in used:
        suffix = f" ({i})"; n = base[:31-len(suffix)] + suffix; i += 1
    used.add(n); return n

def building_sheet(wb, site, b, used, prefix=""):
    ws = wb.create_sheet(sheet_name(prefix + b["building"], used))
    ws.sheet_view.rightToLeft = True
    ws.merge_cells("A1:O1"); c = ws["A1"]
    c.value = f"{site} — {b['building']} — حصر مكعب خرسانة وشطر"
    c.font = Font(bold=True, size=14); c.alignment = Alignment(horizontal="center")
    ws.merge_cells("A2:O2"); c = ws["A2"]
    c.value = ("خرسانة = العدد × الطول × العرض × الارتفاع | شطر = عدد الشطر × طول/محيط الشطر × ارتفاع الشطر"
               + (f" | {b['note']}" if b["note"] else ""))
    c.alignment = WRAP; ws.row_dimensions[2].height = 30
    for i, h in enumerate(COLS, 1):
        c = ws.cell(row=3, column=i, value=h); c.fill = HDR; c.font = HFONT
        c.alignment = Alignment(horizontal="center", wrap_text=True); c.border = THIN
    for i, w in enumerate(WIDTHS, 1): ws.column_dimensions[get_column_letter(i)].width = w
    ws.freeze_panes = "A4"; ws.auto_filter.ref = f"A3:O3"
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.orientation = "landscape"; ws.page_setup.fitToWidth = 1; ws.page_setup.fitToHeight = 0
    r, n, subtotal_rows = 4, 0, []
    for el in b["elements"]:
        start = r
        for l in el["lines"]:
            n += 1
            vals = [n, el["element"], l["description"], l["count"], l["lengthM"], l["widthM"],
                    l["heightM"], f"=D{r}*E{r}*F{r}*G{r}", l["formworkCount"], l["formworkLengthM"],
                    l["formworkHeightM"], f"=I{r}*J{r}*K{r}", l["source"],
                    "نعم" if l["needsReview"] else "لا", l["reviewReason"]]
            for i, v in enumerate(vals, 1):
                c = ws.cell(row=r, column=i, value=v); c.border = THIN
                if i in (3, 13, 15): c.alignment = WRAP
                if i in (5, 6, 7, 8, 10, 11, 12): c.number_format = "0.000"
                if l["needsReview"] and i == 14: c.fill = REV; c.font = BOLD
            ws.row_dimensions[r].height = 28
            r += 1
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=7)
        c = ws.cell(row=r, column=1, value=f"إجمالي {el['element']} — {b['building']}")
        c.font = BOLD; c.alignment = Alignment(horizontal="left")
        for col in (8, 12):
            letter = get_column_letter(col)
            c = ws.cell(row=r, column=col, value=f"=SUM({letter}{start}:{letter}{r-1})")
            c.font = BOLD; c.number_format = "0.000"
        for i in range(1, 16): ws.cell(row=r, column=i).fill = SUB
        subtotal_rows.append(r); r += 1
    ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=7)
    c = ws.cell(row=r, column=1, value=f"إجمالي المبنى — {b['building']}")
    c.font = Font(bold=True, size=12)
    for col in (8, 12):
        letter = get_column_letter(col)
        c = ws.cell(row=r, column=col,
                    value="=" + "+".join(f"{letter}{x}" for x in subtotal_rows))
        c.font = Font(bold=True, size=12); c.number_format = "0.000"
    for i in range(1, 16): ws.cell(row=r, column=i).fill = TOT
    return ws.title, r  # building total row

def summary_sheet(wb, title, entries, used):
    """entries: (site, building, sheet_title, total_row, totals_dict)"""
    ws = wb.create_sheet(sheet_name("ملخص", used), 0)
    ws.sheet_view.rightToLeft = True
    ws.merge_cells("A1:I1"); c = ws["A1"]; c.value = title
    c.font = Font(bold=True, size=14); c.alignment = Alignment(horizontal="center")
    ws.merge_cells("A2:I2"); c = ws["A2"]
    c.value = "التوتالات بمعادلات حية من شيتات المباني، وشاملة المقاس المعلّم مراجعة؛ المعتمد = غير المعلّم مراجعة بس. الأوبروي صفر معتمد لنقص الجداول."
    c.alignment = WRAP; ws.row_dimensions[2].height = 30
    heads = ["الموقع", "المبنى", "خرسانة (م³)", "شطر (م²)", "خرسانة معتمدة (م³)",
             "شطر معتمدة (م²)", "سطور", "سطور مراجعة", "شيت التفاصيل"]
    for i, h in enumerate(heads, 1):
        c = ws.cell(row=3, column=i, value=h); c.fill = HDR; c.font = HFONT; c.border = THIN
        c.alignment = Alignment(horizontal="center", wrap_text=True)
    for i, w in enumerate([16, 38, 14, 14, 16, 16, 9, 12, 30], 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    ws.freeze_panes = "A4"
    r, site_rows = 4, {}
    for site, building, stitle, trow, t in entries:
        q = f"'{stitle}'"
        vals = [site, building, f"={q}!H{trow}", f"={q}!L{trow}",
                t["approvedConcreteM3"], t["approvedFormworkM2"], t["lines"], t["reviewLines"], stitle]
        for i, v in enumerate(vals, 1):
            c = ws.cell(row=r, column=i, value=v); c.border = THIN
            if i in (3, 4, 5, 6): c.number_format = "0.000"
        site_rows.setdefault(site, []).append(r); r += 1
    for site, rows in site_rows.items():
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=2)
        c = ws.cell(row=r, column=1, value=f"إجمالي {site}"); c.font = BOLD
        for col in (3, 4, 5, 6, 7, 8):
            letter = get_column_letter(col)
            c = ws.cell(row=r, column=col, value="=" + "+".join(f"{letter}{x}" for x in rows))
            c.font = BOLD; c.number_format = "0.000" if col <= 6 else "0"
        for i in range(1, 10): ws.cell(row=r, column=i).fill = SUB
        r += 1
    if len(site_rows) > 1:
        allrows = [x for rows in site_rows.values() for x in rows]
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=2)
        c = ws.cell(row=r, column=1, value="الإجمالي العام"); c.font = Font(bold=True, size=12)
        for col in (3, 4, 5, 6, 7, 8):
            letter = get_column_letter(col)
            c = ws.cell(row=r, column=col, value="=" + "+".join(f"{letter}{x}" for x in allrows))
            c.font = Font(bold=True, size=12); c.number_format = "0.000" if col <= 6 else "0"
        for i in range(1, 10): ws.cell(row=r, column=i).fill = TOT
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.orientation = "landscape"; ws.page_setup.fitToWidth = 1

def review_sheet(wb, sites, used):
    ws = wb.create_sheet(sheet_name("مراجعة", used))
    ws.sheet_view.rightToLeft = True
    heads = ["الموقع", "المبنى", "العنصر", "الوصف", "خرسانة (م³)", "شطر (م²)", "سبب المراجعة"]
    for i, h in enumerate(heads, 1):
        c = ws.cell(row=1, column=i, value=h); c.fill = HDR; c.font = HFONT; c.border = THIN
    for i, w in enumerate([16, 34, 12, 60, 12, 12, 60], 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    ws.freeze_panes = "A2"; ws.auto_filter.ref = "A1:G1"
    r = 2
    for s in sites:
        for b in s["buildings"]:
            for el in b["elements"]:
                for l in el["lines"]:
                    if not l["needsReview"]: continue
                    vals = [s["site"], b["building"], el["element"], l["description"],
                            l["concreteM3"], l["formworkM2"], l["reviewReason"]]
                    for i, v in enumerate(vals, 1):
                        c = ws.cell(row=r, column=i, value=v); c.border = THIN
                        if i in (4, 7): c.alignment = WRAP
                        if i in (5, 6): c.number_format = "0.000"
                    ws.row_dimensions[r].height = 28; r += 1
    return r - 2

files = []
for s in doc["sites"]:
    wb = Workbook(); wb.remove(wb.active); used = set(); entries = []
    for b in s["buildings"]:
        stitle, trow = building_sheet(wb, s["site"], b, used)
        entries.append((s["site"], b["building"], stitle, trow, b["totals"]))
    summary_sheet(wb, f"ملخص حصر {s['site']} — مكعب وشطر", entries, used)
    nrev = review_sheet(wb, [s], used)
    path = OUT / "excel" / f"حصر-{s['site']}.xlsx"; wb.save(path); files.append((path, nrev))

wb = Workbook(); wb.remove(wb.active); used = set(); entries = []
for s in doc["sites"]:
    for b in s["buildings"]:
        stitle, trow = building_sheet(wb, s["site"], b, used, prefix=s["site"][:4] + "-")
        entries.append((s["site"], b["building"], stitle, trow, b["totals"]))
summary_sheet(wb, "ملخص حصر سيستم محمد السيد — كل المواقع", entries, used)
nrev = review_sheet(wb, doc["sites"], used)
path = OUT / "excel" / "حصر-شامل-كل-المواقع.xlsx"; wb.save(path); files.append((path, nrev))
for p, n in files: print(p, p.stat().st_size, "review rows", n)
