"""Customer tokenisation and consent-first identity matching (design section 4, Privacy).

Raw e-mail and phone never leave Bronze: Silver keeps only keyed HMAC-SHA256 hashes. Tokens are derived
from the CRM customer id, so they are stable but meaningless outside the platform.
"""
from __future__ import annotations

import hashlib
import hmac
import re
from dataclasses import dataclass

LOYALTY_ID, HASHED_EMAIL, HASHED_PHONE, UNMATCHED = "LOYALTY_ID", "HASHED_EMAIL", "HASHED_PHONE", "UNMATCHED"
CONFIDENCE = {LOYALTY_ID: 1.0, HASHED_EMAIL: 0.95, HASHED_PHONE: 0.85, UNMATCHED: 0.0}


def normalise_email(email: str | None) -> str | None:
    if not email:
        return None
    e = email.strip().lower()
    return e if "@" in e else None


def normalise_phone(phone: str | None) -> str | None:
    """Digits only, Australian mobiles in international form (04xxxxxxxx -> 614xxxxxxxx)."""
    if not phone:
        return None
    digits = re.sub(r"\D", "", phone)
    if digits.startswith("0") and len(digits) == 10:
        digits = "61" + digits[1:]
    return digits or None


def keyed_hash(key: str, kind: str, value: str | None) -> str | None:
    if value is None:
        return None
    return hmac.new(key.encode(), f"{kind}:{value}".encode(), hashlib.sha256).hexdigest()


def hash_email(key: str, email: str | None) -> str | None:
    return keyed_hash(key, "email", normalise_email(email))


def hash_phone(key: str, phone: str | None) -> str | None:
    return keyed_hash(key, "phone", normalise_phone(phone))


def customer_token(key: str, customer_id: str) -> str:
    return keyed_hash(key, "customer", customer_id)[:32]


def unmatched_token(key: str, identifier: str) -> str:
    """Token for identifiers we cannot (or may not) link to a CRM customer; kept separate on purpose."""
    return keyed_hash(key, "unmatched", identifier)[:32]


@dataclass(frozen=True)
class CrmCustomer:
    customer_id: str
    loyalty_id: str | None
    email_hash: str | None
    phone_hash: str | None
    consent_matching: bool


class IdentityIndex:
    """Lookup for resolving sales identifiers to CRM customers."""

    def __init__(self, key: str, customers: list[CrmCustomer]) -> None:
        self.key = key
        self.by_loyalty = {c.loyalty_id: c for c in customers if c.loyalty_id}
        self.by_email: dict[str, list[CrmCustomer]] = {}
        self.by_phone: dict[str, list[CrmCustomer]] = {}
        for c in customers:
            if c.email_hash:
                self.by_email.setdefault(c.email_hash, []).append(c)
            if c.phone_hash:
                self.by_phone.setdefault(c.phone_hash, []).append(c)

    def resolve(self, loyalty_id: str | None, email_hash: str | None, phone_hash: str | None) -> tuple[str | None, str]:
        """(customer_token, method). Loyalty ID first; then hashed e-mail, then phone, only for a single CRM
        customer who gave DATA_MATCHING consent. Anything else with an identifier gets its own UNMATCHED token."""
        if loyalty_id and loyalty_id in self.by_loyalty:
            return customer_token(self.key, self.by_loyalty[loyalty_id].customer_id), LOYALTY_ID
        for value, index, method in ((email_hash, self.by_email, HASHED_EMAIL), (phone_hash, self.by_phone, HASHED_PHONE)):
            matches = index.get(value or "", [])
            if len(matches) == 1 and matches[0].consent_matching:
                return customer_token(self.key, matches[0].customer_id), method
        identifier = email_hash or phone_hash or loyalty_id
        if identifier:
            return unmatched_token(self.key, identifier), UNMATCHED
        return None, UNMATCHED

    def method_for(self, c: CrmCustomer) -> str:
        """Best way this CRM customer can be linked to sales (stage.customer_token.match_method)."""
        if c.loyalty_id:
            return LOYALTY_ID
        if c.consent_matching and c.email_hash and len(self.by_email.get(c.email_hash, [])) == 1:
            return HASHED_EMAIL
        if c.consent_matching and c.phone_hash and len(self.by_phone.get(c.phone_hash, [])) == 1:
            return HASHED_PHONE
        return UNMATCHED
