"""Un tarif OCPI (tel que QualiCharge le publie) → prix au kWh TTC + frais,
heure par heure de la semaine.

QualiCharge stocke chaque tarif déclaré par un opérateur sous la forme de
l'objet `Tariff` du protocole OCPI 2.2 / 2.3 (cf. MTES-MCT/qualicharge,
`src/api/qualicharge/models/tariff.py`). Un tarif est une liste d'éléments,
chacun une liste de composantes de prix, éventuellement restreint (plage
horaire, jours, puissance, durée…) :

    {"type": "AD_HOC_PAYMENT", "currency": "EUR", "tax_included": "YES",
     "elements": [{"price_components": [{"type": "ENERGY", "price": 0.22}],
                   "restrictions": {"start_time": "21:00", "end_time": "08:00"}},
                  {"price_components": [{"type": "ENERGY", "price": 0.53}]}]}

**Règle OCPI** : pour chaque dimension (ENERGY, TIME, PARKING_TIME, FLAT,
CONGESTION_TIME), s'applique le **premier** élément, dans l'ordre du tarif,
qui porte cette dimension et dont les restrictions sont remplies. Ce qu'on en
retient, règles choisies avec l'utilisateur :

- **heure par heure** : on évalue le tarif pour chacune des 168 heures de la
  semaine, en **heure locale** (Europe/Paris — OCPI exprime `start_time` /
  `end_time` dans l'heure du lieu). Toutes les bornes horaires du registre
  tombent à l'heure pile (mesuré le 08/12/2026) : la grille est exacte. Le
  backend lit la case de l'heure de la requête ;
- **pire cas** pour ce qu'on ne peut pas savoir d'avance (durée de la
  session, kWh déjà chargés, puissance, niveau de batterie) : un élément
  soumis à une telle condition est un prix *possible* ; on garde le plus élevé
  des possibles, jusqu'au premier élément sans autre condition que l'heure ;
- **frais** à côté du prix au kWh, sans entrer dans le tri : `TIME` (par
  heure de charge), `PARKING_TIME` (par heure d'occupation), `FLAT` (par
  session), `CONGESTION_TIME` (par heure, seulement quand la station est
  saturée et la batterie assez pleine — seuils gardés pour l'affichage). La
  gratuité du début s'écrit souvent par un élément à 0 € limité à N minutes,
  suivi de l'élément payant : le frais s'applique alors *après* N minutes, et
  jusqu'au `max_duration` de l'élément payant s'il en a un ;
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
FEE_KINDS = {"TIME": "time", "PARKING_TIME": "parking", "FLAT": "flat", "CONGESTION_TIME": "congestion"}

DAYS_OF_WEEK = ("MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY")

# Case de la grille : jour (lundi = 0) × 24 + heure, en heure de Paris.
HOURS_PER_WEEK = len(DAYS_OF_WEEK) * 24

# Restrictions qui dépendent de la session (inconnues d'avance). La durée est
# traitée à part pour les frais (gratuité du début, fin du frais).
SESSION_RESTRICTIONS = (
    "min_kwh",
    "max_kwh",
    "min_current",
    "max_current",
    "min_power",
    "max_power",
    "min_duration",
    "max_duration",
    "min_vehicle_soc",
    "min_congestion_threshold",
)
DURATION_RESTRICTIONS = ("min_duration", "max_duration")
# Seuils de la congestion : ce sont ses conditions d'application, affichées.
CONGESTION_RESTRICTIONS = ("min_vehicle_soc", "min_congestion_threshold")


@dataclass(frozen=True)
class Fee:
    """Un frais hors énergie, TTC. `price` : € par heure (`time`, `parking`,
    `congestion`) ou € par session (`flat`). Il s'applique de
    `after_minutes` (None : dès le départ) à `until_minutes` (None : sans fin)
    de session ; un frais de congestion, seulement batterie ≥
    `min_battery_percent` et station occupée à ≥ `min_occupancy_percent`."""

    kind: str
    price: float
    after_minutes: int | None
    until_minutes: int | None = None
    min_battery_percent: int | None = None
    min_occupancy_percent: int | None = None

    def to_document(self) -> dict:
        return {
            "kind": self.kind,
            "price": self.price,
            "afterMinutes": self.after_minutes,
            "untilMinutes": self.until_minutes,
            "minBatteryPercent": self.min_battery_percent,
            "minOccupancyPercent": self.min_occupancy_percent,
        }

    @classmethod
    def from_document(cls, doc: dict) -> "Fee":
        return cls(
            kind=doc["kind"],
            price=doc["price"],
            after_minutes=doc.get("afterMinutes"),
            until_minutes=doc.get("untilMinutes"),
            min_battery_percent=doc.get("minBatteryPercent"),
            min_occupancy_percent=doc.get("minOccupancyPercent"),
        )


@dataclass(frozen=True)
class TariffPeriod:
    """Ce que coûte une recharge pendant une heure de la semaine."""

    price_per_kwh: float | None
    fees: tuple[Fee, ...]

    def to_document(self) -> dict:
        return {"pricePerKwh": self.price_per_kwh, "fees": [fee.to_document() for fee in self.fees]}

    @classmethod
    def from_document(cls, doc: dict) -> "TariffPeriod":
        return cls(
            price_per_kwh=doc.get("pricePerKwh"),
            fees=tuple(Fee.from_document(fee) for fee in doc.get("fees") or []),
        )


@dataclass(frozen=True)
class TariffSummary:
    """`price_per_kwh` / `fees` : le **pire cas** de la semaine (prix le plus
    élevé, frais de toutes les heures) — ce qu'on affiche quand on ignore
    l'heure. `periods` / `hours` : seulement si le tarif change selon
    l'heure — les périodes distinctes, et pour chacune des 168 heures l'indice
    de sa période ; vides pour un tarif constant."""

    price_per_kwh: float | None
    fees: tuple[Fee, ...]
    periods: tuple[TariffPeriod, ...] = ()
    hours: tuple[int, ...] = ()

    @property
    def price_range(self) -> tuple[float, float] | None:
        """(moins cher, plus cher) au kWh si le prix change selon l'heure."""
        prices = [p.price_per_kwh for p in self.periods if p.price_per_kwh is not None]
        if not prices or min(prices) == max(prices):
            return None
        return min(prices), max(prices)

    @property
    def fees_vary_by_hour(self) -> bool:
        return len({period.fees for period in self.periods}) > 1


def summarize_tariff(tariff: dict) -> TariffSummary | None:
    """Résumé d'un tarif, ou None s'il ne dit rien d'utilisable (autre
    devise, aucun élément lisible)."""
    if tariff.get("currency") not in (None, "EUR"):
        return None
    included = tariff.get("tax_included") == "YES"
    elements = [
        element
        for element in tariff.get("elements") or []
        if isinstance(element, dict) and not (element.get("restrictions") or {}).get("reservation")
    ]

    week = [_period_at(elements, slot, included) for slot in range(HOURS_PER_WEEK)]
    if all(period.price_per_kwh is None and not period.fees for period in week):
        return None

    prices = [period.price_per_kwh for period in week if period.price_per_kwh is not None]
    worst = TariffPeriod(
        price_per_kwh=max(prices) if prices else None,
        fees=_merge_fees(fee for period in week for fee in period.fees),
    )
    distinct = list(dict.fromkeys(week))
    if len(distinct) == 1:
        return TariffSummary(price_per_kwh=worst.price_per_kwh, fees=worst.fees)
    index = {period: i for i, period in enumerate(distinct)}
    return TariffSummary(
        price_per_kwh=worst.price_per_kwh,
        fees=worst.fees,
        periods=tuple(distinct),
        hours=tuple(index[period] for period in week),
    )


def _period_at(elements: list[dict], slot: int, included: bool) -> TariffPeriod:
    day, hour = divmod(slot, 24)
    active = [element for element in elements if _in_time_window(element.get("restrictions") or {}, day, hour)]
    fees: list[Fee] = []
    for dimension, kind in FEE_KINDS.items():
        fees.extend(_fees(active, dimension, kind, included))
    return TariffPeriod(price_per_kwh=_energy_price(active, included), fees=_merge_fees(fees))


def _energy_price(active: list[dict], included: bool) -> float | None:
    """Premier élément ENERGY applicable ; ceux qui le précèdent sous une
    condition de session inconnue comptent comme possibles (pire cas)."""
    possible: list[float] = []
    for element in active:
        price = _dimension_price(element, "ENERGY", included)
        if price is None:
            continue
        possible.append(price)
        restrictions = element.get("restrictions") or {}
        if not any(key in restrictions for key in SESSION_RESTRICTIONS):
            break
    return round(max(possible), 4) if possible else None


def _fees(active: list[dict], dimension: str, kind: str, included: bool) -> list[Fee]:
    """Frais d'une dimension sur la durée de la session. `covered` : minutes
    déjà tarifées (gratuites ou non) par les éléments précédents — un élément
    ne s'applique qu'au-delà. On s'arrête au premier élément qui couvre tout
    le reste de la session sans autre condition."""
    fees: list[Fee] = []
    covered = 0
    for element in active:
        price = _dimension_price(element, dimension, included)
        if price is None:
            continue
        restrictions = element.get("restrictions") or {}
        start = max(_minutes(restrictions.get("min_duration")) or 0, covered)
        end = _minutes(restrictions.get("max_duration"))
        if end is not None and end <= start:
            continue
        ignored = DURATION_RESTRICTIONS + (CONGESTION_RESTRICTIONS if dimension == "CONGESTION_TIME" else ())
        conditional = any(key in restrictions for key in SESSION_RESTRICTIONS if key not in ignored)
        if price > 0:
            fees.append(
                Fee(
                    kind=kind,
                    price=round(price, 4),
                    after_minutes=start or None,
                    until_minutes=end,
                    min_battery_percent=_percent(restrictions.get("min_vehicle_soc")) if kind == "congestion" else None,
                    min_occupancy_percent=(
                        _percent(restrictions.get("min_congestion_threshold")) if kind == "congestion" else None
                    ),
                )
            )
        if conditional:
            continue
        if end is None:
            if start <= covered:
                break
            continue
        if start <= covered:
            covered = end
    return fees


def _merge_fees(fees) -> tuple[Fee, ...]:
    """Un frais par condition d'application (genre, plage de durée, seuils),
    au prix le plus élevé, dans un ordre stable."""
    best: dict[tuple, Fee] = {}
    for fee in fees:
        key = (fee.kind, fee.after_minutes, fee.until_minutes, fee.min_battery_percent, fee.min_occupancy_percent)
        if key not in best or best[key].price < fee.price:
            best[key] = fee
    return tuple(sorted(best.values(), key=lambda fee: (fee.kind, fee.after_minutes or 0, fee.until_minutes or 0)))


def _in_time_window(restrictions: dict, day: int, hour: int) -> bool:
    """L'heure `hour` (début de l'heure) du jour `day` tombe-t-elle dans les
    restrictions de jour et d'horaire de l'élément ? `start_time` > `end_time`
    = plage qui passe minuit ; égaux = toute la journée."""
    days = restrictions.get("day_of_week")
    if isinstance(days, list) and days and DAYS_OF_WEEK[day] not in days:
        return False
    start = _clock_minutes(restrictions.get("start_time"))
    end = _clock_minutes(restrictions.get("end_time"))
    minute = hour * 60
    if start is None and end is None:
        return True
    if start is None:
        return minute < end
    if end is None:
        return minute >= start
    if start < end:
        return start <= minute < end
    if start > end:
        return minute >= start or minute < end
    return True


def _clock_minutes(value) -> int | None:
    """« HH:MM » ou « HH:MM:SS » → minutes depuis minuit."""
    if not isinstance(value, str):
        return None
    parts = value.strip().split(":")
    try:
        hours, minutes = int(parts[0]), int(parts[1]) if len(parts) > 1 else 0
    except ValueError:
        return None
    if not (0 <= hours <= 24 and 0 <= minutes < 60):
        return None
    return hours * 60 + minutes


def _dimension_price(element: dict, dimension: str, included: bool) -> float | None:
    prices = [
        price
        for component in element.get("price_components") or []
        if isinstance(component, dict) and component.get("type") == dimension
        for price in [_ttc(component, included)]
        if price is not None
    ]
    return max(prices) if prices else None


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


def _percent(value) -> int | None:
    if not isinstance(value, (int, float)) or not 0 <= value <= 100:
        return None
    return round(value)
