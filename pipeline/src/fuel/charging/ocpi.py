"""Un tarif OCPI (tel que QualiCharge le publie) → prix au kWh TTC + frais.

QualiCharge stocke chaque tarif déclaré par un opérateur sous la forme de
l'objet `Tariff` du protocole OCPI 2.2 / 2.3 (cf. MTES-MCT/qualicharge,
`src/api/qualicharge/models/tariff.py`). Un tarif est une liste d'éléments,
chacun une liste de composantes de prix, éventuellement restreint (plage
horaire, jours, puissance, durée…) :

    {"type": "AD_HOC_PAYMENT", "currency": "EUR", "tax_included": "YES",
     "elements": [{"price_components": [{"type": "ENERGY", "price": 0.59}]},
                  {"price_components": [{"type": "TIME", "price": 6.0}],
                   "restrictions": {"min_duration": 2700}}]}

Ce qu'on en retient, règle choisie avec l'utilisateur :

- **prix au kWh** = le prix `ENERGY` le **plus élevé** des éléments : celui
  qu'on paie au pire créneau, comme pour le texte libre (cf. tariff_text) ;
- **frais** à côté, sans entrer dans le tri : `TIME` (par heure de charge),
  `PARKING_TIME` (par heure d'occupation), `FLAT` (par session), chacun avec
  la durée à partir de laquelle il s'applique (`min_duration`, en secondes) ;
- les éléments réservés à une **réservation** sont ignorés : ce n'est pas le
  prix à l'acte.

**TTC** : en OCPI 2.3, `tax_included = "YES"` dit que `price` est TTC. Sinon
(`"NO"`, ou OCPI 2.2 qui n'a pas ce champ), `price` est hors taxes et `vat` le
taux en pourcentage ; absent, on applique la TVA française de la recharge,
20 % — QualiCharge n'accepte d'ailleurs que `vat: 20`.
"""
from dataclasses import dataclass

DEFAULT_VAT_PERCENT = 20

# Dimension OCPI → genre de frais affiché. ENERGY est le prix au kWh, à part.
FEE_KINDS = {"TIME": "time", "PARKING_TIME": "parking", "FLAT": "flat"}


@dataclass(frozen=True)
class Fee:
    """Un frais hors énergie, TTC. `price` : € par heure (`time`, `parking`)
    ou € par session (`flat`)."""

    kind: str
    price: float
    after_minutes: int | None

    def to_document(self) -> dict:
        return {"kind": self.kind, "price": self.price, "afterMinutes": self.after_minutes}


@dataclass(frozen=True)
class TariffSummary:
    price_per_kwh: float | None
    fees: tuple[Fee, ...]


def summarize_tariff(tariff: dict) -> TariffSummary | None:
    """Résumé d'un tarif, ou None s'il ne dit rien d'utilisable (autre
    devise, aucun élément lisible)."""
    if tariff.get("currency") not in (None, "EUR"):
        return None
    included = tariff.get("tax_included") == "YES"

    energy: list[float] = []
    fees: dict[tuple[str, int | None], float] = {}
    for element in tariff.get("elements") or []:
        restrictions = element.get("restrictions") or {}
        if restrictions.get("reservation"):
            continue
        after_minutes = _minutes(restrictions.get("min_duration"))
        for component in element.get("price_components") or []:
            price = _ttc(component, included)
            if price is None:
                continue
            dimension = component.get("type")
            if dimension == "ENERGY":
                energy.append(price)
            elif dimension in FEE_KINDS and price > 0:
                key = (FEE_KINDS[dimension], after_minutes)
                fees[key] = max(price, fees.get(key, 0.0))

    if not energy and not fees:
        return None
    return TariffSummary(
        price_per_kwh=round(max(energy), 4) if energy else None,
        fees=tuple(
            Fee(kind=kind, price=round(price, 4), after_minutes=after)
            for (kind, after), price in sorted(fees.items(), key=lambda item: (item[0][0], item[0][1] or 0))
        ),
    )


def _ttc(component: dict, tax_included: bool) -> float | None:
    try:
        price = float(component.get("price"))
    except (TypeError, ValueError):
        return None
    if price < 0:
        return None
    if tax_included:
        return price
    vat = component.get("vat")
    rate = vat if isinstance(vat, (int, float)) and vat >= 0 else DEFAULT_VAT_PERCENT
    return price * (1 + rate / 100)


def _minutes(seconds) -> int | None:
    if not isinstance(seconds, (int, float)) or seconds <= 0:
        return None
    return round(seconds / 60)
