"""Le tarif d'un point de charge lu dans le texte libre de la base IRVE.

Le schéma IRVE statique n'a pas de prix structuré : seulement `gratuit`
(booléen) et `tarification`, du texte libre, optionnel. Mesuré le 08/12/2026
sur 181 156 points : 20,5 % ont un texte, 7,9 % un prix au kWh lisible. Le
texte le plus fréquent (10 730 points) est un paragraphe générique « les tarifs
peuvent varier… consultez l'opérateur » ; viennent ensuite des grilles
générées (« entre 08:00 et 20:00 : 0.30916667€ par kwh de charge, 3.75€ par
heure d'occupation… »), des URL, « Inconnu », « - », « PAYANT »…

Règle **prudente**, choisie pour ne jamais afficher un prix trop flatteur :

- un prix n'est lu que suivi de son unité, `€/kWh` ou `cts/kWh` sous toutes
  leurs graphies (« 0,29€ / kWh », « 0.42€ par kwh », « HPC 49cts/Kwh ») —
  un nombre nu (« 0.4916 ») ne dit pas ce qu'il compte ;
- plusieurs prix au kWh distincts (heures pleines / creuses, abonné ou non) :
  le **plus élevé**, celui qu'on paie sans abonnement ni bon créneau ;
- hors de ]0 ; `MAX_PLAUSIBLE_PER_KWH`] : une coquille, pas un prix ;
- `gratuit = true` : 0 €.

Le texte lui-même est rendu filtré, pour l'affichage : son URL (la grille de
l'opérateur) à part, et le reste seulement s'il porte un chiffre **et** une
unité de prix ou de durée — c'est ce qui écarte le bruit sans liste noire.
"""
import re
from dataclasses import dataclass

# Le prix ad hoc le plus cher relevé en charge rapide approche 1 €/kWh ; au
# double, c'est une saisie erronée (centimes pris pour des euros…).
MAX_PLAUSIBLE_PER_KWH = 1.5

# Longueur du texte affiché : les grilles générées dépassent 400 caractères.
MAX_TEXT_LENGTH = 200

_NUMBER = r"(\d+(?:[.,]\d+)?)"
_PER_KWH = r"\s*(?:ttc\s*)?(?:/|par|le|the)\s*kwh"
_EUROS_PER_KWH = re.compile(_NUMBER + r"\s*(?:€|eur(?:os?)?)" + _PER_KWH, re.IGNORECASE)
_CENTS_PER_KWH = re.compile(_NUMBER + r"\s*(?:cts?|centimes?|c€)" + _PER_KWH, re.IGNORECASE)
_URL = re.compile(r"https?://\S+", re.IGNORECASE)
_PRICE_OR_DURATION_UNIT = re.compile(r"€|\beur|\bcts?\b|kwh|/\s*min|/\s*h\b|heure|minute|session", re.IGNORECASE)


@dataclass(frozen=True)
class TextTariff:
    """Ce que le texte libre apprend d'un point de charge."""

    price_per_kwh: float | None
    text: str | None
    url: str | None


def read_text_tariff(tarification: str | None, free: bool) -> TextTariff:
    raw = " ".join((tarification or "").split())
    url_match = _URL.search(raw)
    url = url_match.group(0).rstrip(".,;)") if url_match else None
    text = _displayable_text(_URL.sub("", raw).strip(" -–:;,"))
    price = 0.0 if free else price_per_kwh(raw)
    return TextTariff(price_per_kwh=price, text=text, url=url)


def price_per_kwh(text: str) -> float | None:
    """Le plus élevé des prix au kWh plausibles du texte, en euros, ou None."""
    prices = [_number(value) for value in _EUROS_PER_KWH.findall(text)]
    prices += [_number(value) / 100 for value in _CENTS_PER_KWH.findall(text)]
    plausible = [p for p in prices if 0 < p <= MAX_PLAUSIBLE_PER_KWH]
    return round(max(plausible), 4) if plausible else None


def _number(value: str) -> float:
    return float(value.replace(",", "."))


def _displayable_text(text: str) -> str | None:
    if not any(ch.isdigit() for ch in text) or not _PRICE_OR_DURATION_UNIT.search(text):
        return None
    if len(text) <= MAX_TEXT_LENGTH:
        return text
    return text[: MAX_TEXT_LENGTH - 1].rstrip() + "…"
