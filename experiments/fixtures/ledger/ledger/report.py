from .money import fmt


def totals(invoices):
    grand = 0.0
    rows = []
    for invoice in invoices:
        amount = invoice.total()
        grand += amount
        rows.append((invoice.number, fmt(amount)))
    rows.append(("TOTAL", fmt(grand)))
    return rows
