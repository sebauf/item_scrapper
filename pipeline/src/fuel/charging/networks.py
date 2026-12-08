"""Enseigne (réseau de recharge) d'un point de charge, d'après la base IRVE.

`nom_enseigne` est saisi par chaque aménageur : 7 519 valeurs distinctes le
08/12/2026, dont beaucoup sont « réseau – lieu » (« Electra Bois-d'Arcy -
E.Leclerc », « IONITY GmbH IONITY Rousset », « Atlante - A9 - Aire de… »).
Sans toilettage, le sélecteur d'enseigne proposerait un réseau par aire
d'autoroute.

La règle est donc un **préfixe** : une enseigne dont la clé (sans accents,
ponctuation ni espaces, en minuscules) commence par celle d'un réseau connu
prend le libellé de ce réseau. C'est le premier mot qui nomme le réseau
(« Electra … - E.Leclerc » est une borne Electra sur un parking Leclerc), d'où
le préfixe plutôt qu'une recherche n'importe où dans le texte. Une valeur
inconnue est gardée telle quelle : table de toilettage, pas liste blanche.

Une valeur **sans aucune lettre** (« 1221 », « 465 »… : 1 659 points le
08/12/2026, sans doute un identifiant interne saisi par erreur) ne nomme
aucun réseau : elle vaut None, sinon le sélecteur proposerait des numéros.
"""
from src.fuel.brands import brand_key

# Libellé → préfixes (forme lisible, passés par `brand_key`). Un préfixe plus long
# l'emporte sur un plus court (« Carrefour Energies » avant « Carrefour »).
_PREFIXES_BY_LABEL = {
    "TotalEnergies": ["TotalEnergies", "Total Energies"],
    "Tesla": ["Tesla"],
    "Ionity": ["IONITY"],
    "Electra": ["Electra"],
    "Fastned": ["Fastned"],
    "Freshmile": ["Freshmile"],
    "Power Dot": ["Power Dot", "PowerDot"],
    "ENGIE Vianeo": ["ENGIE Vianeo"],
    "Izivia": ["IZIVIA"],
    "Allego": ["Allego"],
    "Atlante": ["Atlante"],
    "Driveco": ["DRIVECO"],
    "bp pulse": ["bp pulse"],
    "Avia Volt": ["AVIA VOLT"],
    "Carrefour Energies": ["Carrefour Energies"],
    "Carrefour": ["Carrefour"],
    "Lidl": ["Lidl"],
    "Aldi": ["ALDI"],
    "Auchan": ["Auchan"],
    "E.Leclerc": ["E.Leclerc", "Leclerc"],
    "Intermarché": ["Intermarché"],
    "Système U": ["Système U", "Super U", "Hyper U"],
    "Shell Recharge": ["Shell"],
    "Zunder": ["Zunder"],
    "Bump": ["Bump"],
    "IKEA": ["IKEA"],
}

_PREFIXES: list[tuple[str, str]] = sorted(
    ((brand_key(prefix), label) for label, prefixes in _PREFIXES_BY_LABEL.items() for prefix in prefixes),
    key=lambda entry: len(entry[0]),
    reverse=True,
)


def normalize_network(raw: str | None) -> str | None:
    """Libellé du réseau, la valeur nettoyée si inconnue, None si vide."""
    if raw is None:
        return None
    cleaned = " ".join(raw.split())
    if not any(ch.isalpha() for ch in cleaned):
        return None
    key = brand_key(cleaned)
    for prefix, label in _PREFIXES:
        if key.startswith(prefix):
            return label
    return cleaned
