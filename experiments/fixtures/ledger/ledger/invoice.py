from .money import parse_amount


class Line:
    def __init__(self, description, amount, tax=0.0):
        self.description = description
        self.amount = parse_amount(amount) if isinstance(amount, str) else amount
        self.tax = tax


class Invoice:
    def __init__(self, number, lines):
        self.number = number
        self.lines = lines

    def subtotal(self):
        return sum(line.amount for line in self.lines)

    def tax_total(self):
        return sum(line.tax for line in self.lines)

    def total(self):
        return self.subtotal() + self.tax_total()
