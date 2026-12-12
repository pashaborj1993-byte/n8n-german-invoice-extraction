"""Generates the fictional sample invoices in samples/invoices/ and the matching
expected extractions in samples/expected/. All companies, people, tax IDs and
IBANs are invented. Run: python3 scripts/generate-sample-invoices.py
Requires: pip install reportlab
"""
import json
from pathlib import Path
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib import colors
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle

ROOT = Path(__file__).resolve().parent.parent
OUT_PDF = ROOT / "samples" / "invoices"
OUT_JSON = ROOT / "samples" / "expected"


def iban_de(blz: str, account: str) -> str:
    bban = blz + account.zfill(10)
    num = int("".join(str(int(c, 36)) for c in bban + "DE00"))
    return f"DE{98 - num % 97:02d}{bban}"


def fmt_eur(v: float) -> str:
    s = f"{v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return f"{s} €"


def fmt_iban(iban: str) -> str:
    return " ".join(iban[i:i + 4] for i in range(0, len(iban), 4))


def de_date(iso: str) -> str:
    y, m, d = iso.split("-")
    return f"{d}.{m}.{y}"


ss = getSampleStyleSheet()
small = ParagraphStyle("small", parent=ss["Normal"], fontSize=8, leading=10, textColor=colors.HexColor("#555555"))
normal = ParagraphStyle("n", parent=ss["Normal"], fontSize=10, leading=13)
h1 = ParagraphStyle("h1", parent=ss["Heading1"], fontSize=18, spaceAfter=4)


def render(fname, inv, printed=None, extra_notes=()):
    """printed: overrides for what is *printed* (to plant errors) vs. computed."""
    printed = printed or {}
    s, r = inv["supplier"], inv["recipient"]
    doc = SimpleDocTemplate(str(OUT_PDF / fname), pagesize=A4, leftMargin=20 * mm, rightMargin=20 * mm, topMargin=18 * mm, bottomMargin=18 * mm)
    el = []
    el.append(Paragraph(f"<b>{s['name']}</b> · {s['address']}", small))
    el.append(Spacer(1, 8 * mm))
    rec = [r["name"]] + ([r["address"].replace(", ", "<br/>")] if r.get("address") else [])
    head = Table([[Paragraph("<br/>".join(rec), normal),
                   Paragraph("<br/>".join(x for x in [
                       f"Rechnungsnummer: <b>{inv['invoice_number']}</b>",
                       f"Rechnungsdatum: {de_date(inv['invoice_date'])}",
                       f"Leistungsdatum: {inv['service_date']}" if inv.get("service_date") else "",
                   ] if x), normal)]], colWidths=[95 * mm, 75 * mm])
    head.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP")]))
    el += [head, Spacer(1, 10 * mm), Paragraph("Rechnung", h1), Spacer(1, 2 * mm)]
    el.append(Paragraph("Sehr geehrte Damen und Herren,<br/>für unsere Leistungen erlauben wir uns, wie folgt zu berechnen:", normal))
    el.append(Spacer(1, 4 * mm))

    rows = [["Pos.", "Beschreibung", "Menge", "Einzelpreis", "USt.", "Gesamt netto"]]
    for i, li in enumerate(inv["line_items"], 1):
        net = printed.get(("line", i), li["net_amount"])
        rows.append([str(i), Paragraph(li["description"], normal), f"{li['quantity']:g} {li['unit']}",
                     fmt_eur(li["unit_price"]), f"{li['vat_rate']:g} %", fmt_eur(net)])
    t = Table(rows, colWidths=[11 * mm, 68 * mm, 22 * mm, 25 * mm, 14 * mm, 30 * mm])
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1f3a5f")), ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTSIZE", (0, 0), (-1, -1), 9), ("ALIGN", (2, 0), (-1, -1), "RIGHT"), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LINEBELOW", (0, 1), (-1, -1), 0.25, colors.HexColor("#cccccc")),
    ]))
    el += [t, Spacer(1, 4 * mm)]

    tot = [["Summe netto", fmt_eur(inv["total_net"])]]
    for b in inv["vat_breakdown"]:
        if b["rate"]:
            tot.append([f"zzgl. {b['rate']:g} % USt. auf {fmt_eur(b['net'])}", fmt_eur(b["vat"])])
    tot.append(["Rechnungsbetrag", fmt_eur(inv["total_gross"])])
    tt = Table(tot, colWidths=[70 * mm, 30 * mm], hAlign="RIGHT")
    tt.setStyle(TableStyle([("ALIGN", (1, 0), (1, -1), "RIGHT"), ("FONTSIZE", (0, 0), (-1, -1), 10),
                            ("LINEABOVE", (0, -1), (-1, -1), 1, colors.black), ("FONTNAME", (0, -1), (-1, -1), "Helvetica-Bold")]))
    el += [tt, Spacer(1, 8 * mm)]
    for n in extra_notes:
        el.append(Paragraph(n, normal))
    el.append(Paragraph(inv["payment_terms"], normal))
    el.append(Spacer(1, 12 * mm))

    tax = s.get("vat_id") and f"USt-IdNr.: {s['vat_id']}" or s.get("tax_number") and f"Steuernummer: {s['tax_number']}" or ""
    foot = f"{s['name']} · {s['address']}<br/>{tax}<br/>Bankverbindung: IBAN {fmt_iban(inv['iban'])} · BIC {inv['bic']}"
    el.append(Paragraph(foot, small))
    doc.build(el)


def party(name, address, vat_id=None, tax_number=None):
    return {"name": name, "address": address, "vat_id": vat_id, "tax_number": tax_number}


def finish(inv):
    base = {"document_type": "invoice", "language": "de", "currency": "EUR", "reverse_charge": False, "small_business": False, "notes": None}
    return {**base, **inv}


invoices = []

# 1. IT services, 19 %
iban1 = iban_de("20050550", "1234567890")
invoices.append(("01-it-services-19.pdf", finish({
    "supplier": party("Nordlicht IT-Services GmbH", "Speicherstraße 12, 20457 Hamburg", vat_id="DE123456789"),
    "recipient": party("Hoffmann Bau GmbH", "Industrieweg 4, 21073 Hamburg"),
    "invoice_number": "RE-2026-1148", "invoice_date": "2026-11-28", "service_date": "01.11.2026 - 30.11.2026",
    "due_date": "2026-12-12",
    "line_items": [
        {"description": "Server-Wartung und Monitoring November", "quantity": 12, "unit": "Std.", "unit_price": 95.0, "net_amount": 1140.0, "vat_rate": 19},
        {"description": "Backup-Lizenz (Jahrespauschale)", "quantity": 1, "unit": "pauschal", "unit_price": 360.0, "net_amount": 360.0, "vat_rate": 19},
    ],
    "vat_breakdown": [{"rate": 19, "net": 1500.0, "vat": 285.0}],
    "total_net": 1500.0, "total_vat": 285.0, "total_gross": 1785.0,
    "iban": iban1, "bic": "HASPDEHHXXX", "payment_terms": "Zahlbar innerhalb von 14 Tagen ohne Abzug bis zum 12.12.2026.",
}), {}, []))

# 2. Catering, mixed 7 % / 19 %, small-amount invoice (<= 250 EUR)
iban2 = iban_de("70150000", "88776655")
invoices.append(("02-catering-mixed-7-19.pdf", finish({
    "supplier": party("Bäckerei Sonnenkorn Inh. Peter Brandt", "Lindenallee 3, 80331 München", tax_number="143/215/50981"),
    "recipient": party("Muster Digital GmbH", "Torstraße 101, 10119 Berlin"),
    "invoice_number": "2026-0912", "invoice_date": "2026-12-03", "service_date": "03.12.2026",
    "due_date": "2026-12-10",
    "line_items": [
        {"description": "Frühstücksplatte groß (Lieferung)", "quantity": 3, "unit": "Stk.", "unit_price": 45.0, "net_amount": 135.0, "vat_rate": 7},
        {"description": "Kaffee-Service inkl. Geschirr", "quantity": 1, "unit": "pauschal", "unit_price": 50.0, "net_amount": 50.0, "vat_rate": 19},
        {"description": "Lieferpauschale", "quantity": 1, "unit": "pauschal", "unit_price": 15.0, "net_amount": 15.0, "vat_rate": 19},
    ],
    "vat_breakdown": [{"rate": 7, "net": 135.0, "vat": 9.45}, {"rate": 19, "net": 65.0, "vat": 12.35}],
    "total_net": 200.0, "total_vat": 21.80, "total_gross": 221.80,
    "iban": iban2, "bic": "SSKMDEMMXXX", "payment_terms": "Zahlbar innerhalb von 7 Tagen.",
}), {}, []))

# 3. Freelancer under § 19 UStG (no VAT)
iban3 = iban_de("43060967", "4455667788")
invoices.append(("03-freelancer-kleinunternehmer.pdf", finish({
    "supplier": party("Lena Vogel Fotografie", "Am Hafen 7, 28217 Bremen", tax_number="60/123/45678"),
    "recipient": party("Kaffeerösterei Nord GmbH", "Großer Burstah 21, 20457 Hamburg"),
    "invoice_number": "LV-26-031", "invoice_date": "2026-11-20", "service_date": "14.11.2026",
    "due_date": "2026-12-04",
    "line_items": [
        {"description": "Produktfotografie Onlineshop, halber Tag inkl. Bildbearbeitung (25 Bilder)", "quantity": 1, "unit": "pauschal", "unit_price": 450.0, "net_amount": 450.0, "vat_rate": 0},
    ],
    "vat_breakdown": [{"rate": 0, "net": 450.0, "vat": 0.0}],
    "total_net": 450.0, "total_vat": 0.0, "total_gross": 450.0,
    "iban": iban3, "bic": "GENODEM1GLS", "payment_terms": "Bitte überweisen Sie den Betrag innerhalb von 14 Tagen.",
    "small_business": True,
}), {}, ["Gemäß § 19 UStG wird keine Umsatzsteuer berechnet."]))

# 4. Invoice with planted errors: line math, VAT math, sum, bad IBAN, no recipient address, no tax ID
good = iban_de("10010010", "9988776655")
bad_iban = good[:2] + f"{(int(good[2:4]) + 1) % 100:02d}" + good[4:]
invoices.append(("04-invoice-with-errors.pdf", finish({
    "supplier": party("Schnell & Billig Handels GmbH", "Gewerbepark 99, 12345 Musterstadt"),
    "recipient": party("Muster Digital GmbH", None),
    "invoice_number": "SB-77812", "invoice_date": "2026-12-01", "service_date": None,
    "due_date": "2026-11-25",
    "line_items": [
        {"description": "Bürostuhl ergonomisch", "quantity": 10, "unit": "Stk.", "unit_price": 89.9, "net_amount": 889.9, "vat_rate": 19},
        {"description": "Montage", "quantity": 1, "unit": "pauschal", "unit_price": 100.0, "net_amount": 100.0, "vat_rate": 19},
    ],
    "vat_breakdown": [{"rate": 19, "net": 1000.0, "vat": 199.0}],
    "total_net": 1000.0, "total_vat": 199.0, "total_gross": 1199.0,
    "iban": bad_iban, "bic": "PBNKDEFFXXX", "payment_terms": "Zahlbar ohne Abzug bis 25.11.2026.",
}), {}, []))

OUT_PDF.mkdir(parents=True, exist_ok=True)
OUT_JSON.mkdir(parents=True, exist_ok=True)
for fname, inv, printed, notes in invoices:
    render(fname, inv, printed, notes)
    (OUT_JSON / fname.replace(".pdf", ".json")).write_text(json.dumps(inv, ensure_ascii=False, indent=2) + "\n")
    print("wrote", fname)
