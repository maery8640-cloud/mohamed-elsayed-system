#!/usr/bin/env python3
"""Unified takeoff for Mohamed Elsayed system from measured source files only.
No invented dimensions: zero/review lines carry the source reason."""
import json, csv, pathlib, collections, re

HOME = pathlib.Path.home()
OUT = HOME / "workspace/mohamed-elsayed-system/takeoff"
SRC = HOME / "workspace/upload-sayed"
CANON = ["قواعد", "رقاب", "ميدا", "عمود", "سقف"]
EXPAND = {
    "ميدات": ["ميدا"], "ميدة": ["ميدا"], "أعمدة": ["عمود"],
    "رقاب/عمود": ["رقاب", "عمود"], "ميدات/كمرات": ["ميدا"],
    "قواعد/حائط": ["قواعد"],
    "قواعد/رقاب/ميدات/عمود/سقف": CANON, "الكل": CANON,
    "عمود+رقبة": ["عمود+رقبة"],
}

def norm_elements(e):
    return EXPAND.get(e, [e])

# site -> building -> ordered list of raw rows {kind, element, description, count, L,W,H, needsReview, notes}
raw = collections.defaultdict(lambda: collections.defaultdict(list))
building_notes = {}

def add(site, building, row):
    raw[site][building].append(row)

# 1) Supplementary = Aman original (177) + Chedi/Oberoi rows (76) + 228 new. Verified superset.
sup = json.loads((SRC / "حصر-تكميلي-أمان-واتشيدي-والأوبروي.json").read_text())["rows"]
aman = json.loads((SRC / "حصر-AmanSamar-مكعب-شطر.json").read_text())["rows"]
oc = json.loads((SRC / "حصر-مكعب-وشطر-Oberoi-Chedi/systm-mhmd-rows.json").read_text())
def key(r): return (r.get("site", "Aman Samar"), r["building"], r["kind"], r["element"],
                    r["description"], r["count"], r["lengthM"], r["widthM"], r["heightM"])
supkeys = collections.Counter(key(r) for r in sup)
assert all(supkeys[key(r)] for r in aman), "Aman original not subset of supplementary"
assert all(supkeys[key(r)] for r in oc), "Oberoi-Chedi rows not subset of supplementary"
for r in sup:
    add(r["site"], r["building"], dict(kind=r["kind"], element=r["element"],
        description=r["description"], count=r["count"], lengthM=r["lengthM"],
        widthM=r["widthM"], heightM=r["heightM"], needsReview=bool(r["needsReview"]),
        notes=r.get("notes", "")))

# 2) Faena
fa = json.loads((SRC / "حصر-Faena-مكعب-وشطر.json").read_text())
for b in fa["buildings"]:
    building_notes[("Faena", b["name"])] = b.get("note", "")
    for kind, rows in (("concrete", b["concrete_rows"]), ("formwork", b["formwork_rows"])):
        for r in rows:
            add("Faena", b["name"], dict(kind=kind, element=r["element"],
                description=r["description"], count=r["count"], lengthM=r["lengthM"],
                widthM=r["widthM"], heightM=r["heightM"], needsReview=bool(r["needsReview"]),
                notes=r.get("notes", "")))

# 3) Polo
def polo_element(e, kind):
    if "ورقاب" in e or "كل العناصر" in e or "وميدا" in e: return None
    s = e.replace("شطر ", "")
    if re.match(r"^(CF|F)\d", s): return "قواعد"
    if s.startswith(("قواعد", "قاعدة")): return "قواعد"
    if s.startswith("رقاب"): return "رقاب"
    if s.startswith("ميدا"): return "ميدا"
    if s.startswith("أعمدة"): return "عمود"
    if s.startswith("سقف"): return "سقف"
    return None  # combined formwork placeholder
polo_rows = list(csv.DictReader(open(HOME / "workspace/polo-takeoff/rows.csv")))
for r in polo_rows:
    el = polo_element(r["element"], r["sheetKind"])
    if el is None:
        continue  # zero-review combined placeholder; per-element zero lines already exist in concrete rows
    add("Polo", r["building"], dict(kind=r["sheetKind"], element=el,
        description=f"{r['element']} — {r['description']}", count=float(r["count"]),
        lengthM=float(r["lengthM"]), widthM=float(r["widthM"]), heightM=float(r["heightM"]),
        needsReview=(r["needsReview"] == "true"), notes=r["notes"]))

# 4) Buildings with zero approved quantity (from source reports) — zero + review, no invented dims
ZERO_BUILDINGS = {
 "Aman Samar": {
  "Spa House": "واجهات معمارية + SOG/بلاطة أرضية تسليح بلا مساحة/سمك مؤكدين في لوحة واحدة",
  "Two Bedroom Guest Pavilion Villa": "GA أرضي GP11&1 بس، لا جدول قواعد",
  "Zone 2 Area A": "بلاطات سقف GP1/11/18 وGP22/24 تسليح بسماكات 180/200/250 وبلا مساحة مكتوبة؛ كشف كميات quantity.pdf ده BOQ مش لوحة فما اعتمدش للقياس",
 },
 "Chedi": {
  "Branded Residence BR07": "كي بلان ميدات 1/21 + سقف جزئي + بامب روم 2/10؛ أطوال/قطاعات غير مكتملة",
  "Branded Residence BR09": "منهول فقط، خارج العناصر/بلا أبعاد مكتملة",
  "Branded Residence BR08": "DWG بس — لا لوحات PDF/جداول للقياس",
  "Branded Residence BR14": "DWG بس — لا لوحات PDF/جداول للقياس",
  "Cluster 15": "DWG بس — لا لوحات PDF/جداول للقياس",
  "Cluster 22": "كي بلان ميدات بجدول قطاعات + تفصيلة واحدة من 5؛ أطوال باقي الميدات غير موجودة، سقف/قواعد بلا مساحات",
  "Cluster 23": "كي بلان ميدات بجدول قطاعات 1/9 + لوحتا بامب/لبشة؛ أطوال الميدات ناقصة",
  "Cluster 24": "تفصيلة عمود/حائط واحدة بلا كي بلان/عدد",
  "Cluster 29-30-32": "DWG بس — لا لوحات PDF/جداول للقياس",
  "Heritage Wall": "معماري CL22 فقط",
  "Spa": "7.pdf لا نص/غير مقروء بالاستخراج",
  "Wastewater Pump Station No. 1": "منهول براند 9 مصنف هنا، بلا أبعاد مكتملة",
 },
 "Oberoi": {
  "5 & 6 Bedrooms": "لاندسكيب/مياه، لا عناصر إنشائية قابلة للقياس",
  "5 Bedroom": "تشطيبات داخلية ID، لا إنشائي",
  "BOH": "سلالم فقط (7 من 12)، خارج العناصر الخمسة؛ لا قواعد/أعمدة/سقف",
  "Boundary Wall": "سور Branded Villa 7: GA/قطاعات، ناقص جداول قواعد ولوحات 1500079-81",
  "Branded Villa 05": "سور فقط + نسختين مكررين من 1500066؛ لوحة التعليقات 1500061 غير موجودة، لا جدول قواعد",
  "Branded Villa 06": "سور فقط، قطاعات/واجهات بلا جدول قواعد مكتمل",
  "Branded Villa 08": "سور فقط 3 لوحات من مجموعة أكبر",
  "Branded Villa 8": "لوحة واحدة، ختمها Branded Villa 8 Landscape Walls (مصنفة غلط)، بلا أبعاد قواعد",
  "Branded Villa 9 & 10": "BBS ميدات فقط + كفر؛ كي بلان/جدول قطاعات الميدات غير موجود، أطوال حديد لا تساوي طول خرسانة",
  "Electrical Substation-2": "كي بلان قواعد F01×8/F02×4/F03×2 وأعمدة، لوحة أبعاد القواعد 0022004 وتفاصيل الأعمدة غير موجودة",
  "Pool Bar": "معماري فقط",
  "Pool Facilities & Changing Room": "BBS فقط؛ أعداد قواعد F01×12/F02×4/FC01×1 من BBS بلا أبعاد خرسانة",
  "Presidential Villa": "جلوس/حائط + لوحة ختمها Branded Villa 8 Landscape Walls؛ لا GA/جداول",
  "Standard Villa": "GA قواعد بدون حمام سباحة (لبشة 250/450/900) + جدول أعمدة C01-C05 وGA دور أرضي بحمام؛ مساحات اللبشة/السقف غير مغلقة بأبعاد مكتوبة وDO NOT SCALE، ارتفاع رقاب/أعمدة غير مذكور",
  "Standard Villa Boundary Wall": "60 لوحة: 5 سور + 55 تفاصيل تسليح قواعد SV متعددة؛ تعليق صريح بطلب إضافة جدول قواعد، سمك/أبعاد خرسانة غير مكتملة",
  "غير مؤكد - يحتاج مراجعة": "تقارير SOR + لوحات مكررة/غير مؤكدة المبنى",
 },
}
for site, buildings in ZERO_BUILDINGS.items():
    for name, reason in buildings.items():
        assert name not in raw[site], (site, name)
        building_notes[(site, name)] = reason
        raw[site][name] = []  # zero lines generated per element below

# Known reasons for missing elements in measured buildings (from source reports)
ELEMENT_REASONS = {
 ("Aman Samar", "Guest Pavilion GP-18", "سقف"): "لا GA سقف؛ الموجود 2RF-0331471 Key Plan أعمدة وكمرات 200X600 من غير أطوال/سمك بلاطة",
 ("Aman Samar", "Pool Facilities", "سقف"): "لا لوحات GA سقف",
 ("Aman Samar", "Suite 15-17", "رقاب"): "لا لوحات رقاب في المجلد (الموجود أساسات + أعمدة أول→رووف بس)",
 ("Aman Samar", "Suite 15-17", "ميدا"): "لا لوحات ميدات في المجلد",
 ("Aman Samar", "Suite 15-17", "سقف"): "لا لوحات سقف في المجلد",
 ("Aman Samar", "Suite 7-9", "رقاب"): "لا لوحات رقاب في المجلد (الموجود أساسات + أعمدة أول→رووف بس)",
 ("Aman Samar", "Suite 7-9", "ميدا"): "لا لوحات ميدات في المجلد",
 ("Aman Samar", "Suite 7-9", "سقف"): "لا لوحات سقف في المجلد",
 ("Aman Samar", "Suite 19-21", "ميدا"): "لا لوحات ميدات (الموجود أساسات B1 + رقاب بس)",
 ("Aman Samar", "Suite 19-21", "عمود"): "لا لوحات عمود فوق الأرضي (الموجود أساسات B1 + رقاب بس)",
 ("Aman Samar", "Suite 19-21", "سقف"): "لا لوحات سقف (الموجود أساسات B1 + رقاب بس)",
 ("Chedi", "Branded Residence BR01", "قواعد"): "مكتوب إنها تقدم منفصلًا — لا جدول قواعد في الملفات",
 ("Chedi", "Branded Residence BR01", "رقاب"): "لا لوحات رقاب في الملفات",
 ("Chedi", "Branded Residence BR01", "ميدا"): "لا لوحات ميدات في الملفات",
 ("Chedi", "Branded Residence BR01", "سقف"): "سقف T=250 بلا مساحة مغلقة/جدول كمرات",
 ("Chedi", "Branded Residence BR04", "قواعد"): "لا لوحات قواعد في الملفات",
 ("Chedi", "Branded Residence BR04", "رقاب"): "لا لوحات رقاب في الملفات",
 ("Chedi", "Branded Residence BR04", "ميدا"): "ميدات كي بلان فقط 1/22 — تفاصيل 21 لوحة ناقصة",
 ("Chedi", "Branded Residence BR04", "سقف"): "لا لوحات سقف في الملفات",
 ("Chedi", "Branded Residence BR06", "قواعد"): "لا لوحات قواعد في الملفات",
 ("Chedi", "Branded Residence BR06", "رقاب"): "لا لوحات رقاب في الملفات",
 ("Chedi", "Branded Residence BR06", "عمود"): "لا لوحات أعمدة في الملفات",
 ("Chedi", "Branded Residence BR06", "سقف"): "لا لوحات سقف في الملفات",
}

def make_line(conc=None, form=None):
    base = conc or form
    line = {
        "description": base["description"],
        "count": conc["count"] if conc else 0,
        "lengthM": conc["lengthM"] if conc else 0,
        "widthM": conc["widthM"] if conc else 0,
        "heightM": conc["heightM"] if conc else 0,
        "formworkCount": form["count"] if form else 0,
        "formworkLengthM": form["lengthM"] if form else 0,
        "formworkHeightM": form["heightM"] if form else 0,
        "formworkDescription": form["description"] if form else "",
        "source": "; ".join(x for x in [(conc or {}).get("notes", ""), (form or {}).get("notes", "")] if x),
        "needsReview": bool((conc and conc["needsReview"]) or (form and form["needsReview"])),
    }
    line["concreteM3"] = round(line["count"] * line["lengthM"] * line["widthM"] * line["heightM"], 6)
    line["formworkM2"] = round(line["formworkCount"] * line["formworkLengthM"] * line["formworkHeightM"], 6)
    if line["needsReview"]:
        reasons = [x for x in [(conc or {}).get("notes", ""), (form or {}).get("notes", "")] if x]
        line["reviewReason"] = "; ".join(dict.fromkeys(reasons)) or base["description"]
    else:
        line["reviewReason"] = ""
    return line

def pair_rows(rows):
    """Pair concrete+formwork: adjacent interleaved (supplementary) or parallel lists (Faena/Polo)."""
    lines, pending = [], None
    concs = [r for r in rows if r["kind"] == "concrete"]
    forms = [r for r in rows if r["kind"] == "formwork"]
    # interleaved detection: kinds alternate in source order
    kinds = [r["kind"] for r in rows]
    interleaved = any(kinds[i] != kinds[i+1] for i in range(len(kinds)-1)) and len(concs) and len(forms) \
        and not (kinds == ["concrete"]*len(concs) + ["formwork"]*len(forms))
    if interleaved:
        for r in rows:
            if r["kind"] == "concrete":
                if pending: lines.append(make_line(conc=pending))
                pending = r
            else:
                lines.append(make_line(conc=pending, form=r)); pending = None
        if pending: lines.append(make_line(conc=pending))
    elif len(concs) == len(forms):
        lines = [make_line(conc=c, form=f) for c, f in zip(concs, forms)]
    else:
        used = [False]*len(forms)
        for c in concs:
            # match by stripped description token overlap, else same index
            best, bestscore = None, 0
            ctoks = set(re.findall(r"[A-Za-z0-9\-]+", c["description"]))
            for i, f in enumerate(forms):
                if used[i]: continue
                ftoks = set(re.findall(r"[A-Za-z0-9\-]+", f["description"]))
                score = len(ctoks & ftoks)
                if score > bestscore: best, bestscore = i, score
            if best is not None and bestscore >= 1:
                used[best] = True; lines.append(make_line(conc=c, form=forms[best]))
            else:
                lines.append(make_line(conc=c))
        for i, f in enumerate(forms):
            if not used[i]: lines.append(make_line(form=f))
    return lines

SITE_ORDER = ["Aman Samar", "Faena", "Chedi", "Oberoi", "Polo"]
sites = []
grand = {"concreteM3": 0.0, "formworkM2": 0.0, "reviewLines": 0, "lines": 0}
for site in SITE_ORDER:
    site_obj = {"site": site, "buildings": []}
    st = {"concreteM3": 0.0, "formworkM2": 0.0, "approvedConcreteM3": 0.0,
          "approvedFormworkM2": 0.0, "reviewConcreteM3": 0.0, "reviewFormworkM2": 0.0,
          "reviewLines": 0, "lines": 0}
    for building in sorted(raw[site].keys()):
        rows = raw[site][building]
        by_el = collections.defaultdict(list)
        for r in rows:
            for el in norm_elements(r["element"]):
                by_el[el].append(r)
        elements = []
        bt = dict(st)  # copy keys zeroed below
        bt = {k: 0.0 if isinstance(v, float) else 0 for k, v in st.items()}
        for el in CANON + (["عمود+رقبة"] if "عمود+رقبة" in by_el else []):
            lines = pair_rows(by_el.get(el, []))
            if not lines:
                reason = ELEMENT_REASONS.get((site, building, el)) or \
                    building_notes.get((site, building)) or \
                    "لا توجد سطور مقاسة لهذا العنصر في البيانات المصدر"
                lines = [make_line(conc=dict(description=f"{el}: غير مقاس — {reason}", count=0,
                    lengthM=0, widthM=0, heightM=0, needsReview=True, notes=reason))]
            et = {"concreteM3": round(sum(l["concreteM3"] for l in lines), 3),
                  "formworkM2": round(sum(l["formworkM2"] for l in lines), 3),
                  "approvedConcreteM3": round(sum(l["concreteM3"] for l in lines if not l["needsReview"]), 3),
                  "approvedFormworkM2": round(sum(l["formworkM2"] for l in lines if not l["needsReview"]), 3),
                  "reviewConcreteM3": round(sum(l["concreteM3"] for l in lines if l["needsReview"]), 3),
                  "reviewFormworkM2": round(sum(l["formworkM2"] for l in lines if l["needsReview"]), 3),
                  "reviewLines": sum(1 for l in lines if l["needsReview"]), "lines": len(lines)}
            elements.append({"element": el, "lines": lines, "totals": et})
            for l in lines:
                bt["concreteM3"] += l["concreteM3"]; bt["formworkM2"] += l["formworkM2"]
                bt["approvedConcreteM3"] += 0 if l["needsReview"] else l["concreteM3"]
                bt["approvedFormworkM2"] += 0 if l["needsReview"] else l["formworkM2"]
                bt["reviewConcreteM3"] += l["concreteM3"] if l["needsReview"] else 0
                bt["reviewFormworkM2"] += l["formworkM2"] if l["needsReview"] else 0
                bt["reviewLines"] += 1 if l["needsReview"] else 0; bt["lines"] += 1
        bt = {k: (round(v, 3) if isinstance(v, float) else v) for k, v in bt.items()}
        site_obj["buildings"].append({"building": building,
            "note": building_notes.get((site, building), ""), "elements": elements, "totals": bt})
        for k in st: st[k] += bt[k]
    site_obj["totals"] = {k: (round(v, 3) if isinstance(v, float) else v) for k, v in st.items()}
    sites.append(site_obj)
    grand["concreteM3"] += st["concreteM3"]; grand["formworkM2"] += st["formworkM2"]
    grand["reviewLines"] += st["reviewLines"]; grand["lines"] += st["lines"]
grand = {k: (round(v, 3) if isinstance(v, float) else v) for k, v in grand.items()}

doc = {
 "title": "تكعيب سيستم محمد السيد — مكعب خرسانة وشطر بالتفاصيل",
 "generatedFrom": [
   "upload-sayed/حصر-تكميلي-أمان-واتشيدي-والأوبروي.json (481 سطر؛ شامل حصر Aman Samar الأصلي 177 وحصر Oberoi-Chedi ‏76 — اتحقق إنهم جزء منه فما اتكرروش)",
   "upload-sayed/حصر-Faena-مكعب-وشطر.json",
   "upload-sayed/حصر-مكعب-وشطر-Oberoi-Chedi/تقرير-الحصر.md (مباني صفر معتمد)",
   "polo-takeoff/rows.csv"],
 "method": {
   "concrete": "خرسانة م³ = العدد × الطول × العرض × الارتفاع (بلاطات Faena: الطول=المساحة م² والعرض=1 كما في المصدر)",
   "formwork": "شطر م² = عدد الشطر × طول/محيط الشطر × ارتفاع الشطر (قواعد: محيط×عمق، رقاب/عمود: محيط×ارتفاع، كمرات Faena: جوانب بس، ميدة BR06: وجهان)",
   "review": "أي رقم مش مؤكد من اللوحة معلّم needsReview بسببه من غير تخمين؛ التوتالات شاملة المقاس المعلّم مراجعة، وفيه توتال معتمد (غير معلّم) منفصل",
   "oberoi": "الأوبروي صفر معتمد لنقص الجداول/اللوحات الحاكمة — كل مبانيه صفر معلّمة مراجعة"},
 "grandTotals": grand, "sites": sites}
(OUT / "takeoff.json").write_text(json.dumps(doc, ensure_ascii=False, indent=1))
for s in sites:
    print(s["site"], s["totals"], "buildings", len(s["buildings"]))
print("GRAND", grand)
