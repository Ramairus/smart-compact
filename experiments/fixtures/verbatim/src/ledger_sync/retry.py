"""Retry policy for transient database errors."""

import random
import time


class RetryPolicy:
    def __init__(self, max_attempts, backoff, base_delay_ms, jitter, retry_on):
        self.max_attempts = max_attempts
        self.backoff = backoff
        self.base_delay_ms = base_delay_ms
        self.jitter = jitter
        self.retry_on = set(retry_on)

    def delay_ms(self, attempt):
        if self.backoff == "exponential":
            delay = self.base_delay_ms * (2 ** (attempt - 1))
        else:
            delay = self.base_delay_ms
        return delay * (1 + random.uniform(-self.jitter, self.jitter))

    def run(self, fn, classify):
        for attempt in range(1, self.max_attempts + 1):
            try:
                return fn()
            except Exception as error:
                if classify(error) not in self.retry_on or attempt == self.max_attempts:
                    raise
                time.sleep(self.delay_ms(attempt) / 1000)
