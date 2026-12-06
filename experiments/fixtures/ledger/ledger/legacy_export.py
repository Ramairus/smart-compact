import csv


def export(invoices, path):
    with open(path, "w", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["number", "total"])
        for invoice in invoices:
            writer.writerow([invoice.number, round(float(invoice.total()), 2)])
