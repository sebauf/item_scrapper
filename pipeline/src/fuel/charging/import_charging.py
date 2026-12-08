"""Tâche d'import quotidien des bornes de recharge (DAG `ev_charging_dag`).

    python -m src.fuel.charging.import_charging

Dans cet ordre :

1. télécharger le registre des tarifs QualiCharge (petit, gardé en mémoire) ;
   indisponible ou illisible → on garde les tarifs QualiCharge déjà en base,
   comme l'import carburant garde les enseignes OSM ;
2. lire la base IRVE au fil du téléchargement et **remplacer** chaque point
   de charge dans `charging_stations`, par lots ;
3. supprimer les points absents de ce fichier — seulement après le garde-fou :
   un fichier qui ramène moins de la moitié des points connus lève
   `TruncatedFeedError` et ne supprime rien. Les lots déjà écrits restent (ce
   sont des données fraîches) ; ce que le garde-fou protège, c'est la
   suppression, seule étape destructrice ;
4. journaliser la couverture des prix, par source et par palier de puissance,
   et la part des tarifs qui changent selon l'heure : la seule mesure de ce
   que vaut le registre QualiCharge en production.
"""
from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import datetime

from pymongo import ReplaceOne
from pymongo.collection import Collection
from pymongo.database import Database

from src.clock import naive_utc_now
from src.database import open_database
from src.fuel.charging.irve import PRICE_SOURCE_QUALICHARGE, parse_charge_point, stream_rows
from src.fuel.charging.ocpi import Fee, TariffPeriod, TariffSummary
from src.fuel.charging.qualicharge import fetch_tariffs
from src.fuel.import_stations import MIN_KEPT_RATIO, TruncatedFeedError

COLLECTION = "charging_stations"

BATCH_SIZE = 5_000

# Mêmes paliers que le filtre « puissance minimale » de la page.
POWER_TIERS = ((150, "≥ 150 kW"), (50, "50–149 kW"), (22, "22–49 kW"), (0, "< 22 kW"))
UNKNOWN_POWER = "puissance inconnue"


@dataclass
class ImportReport:
    rows: int = 0
    imported: int = 0
    by_source: Counter = field(default_factory=Counter)
    priced_by_tier: Counter = field(default_factory=Counter)
    total_by_tier: Counter = field(default_factory=Counter)
    hourly_tariffs: int = 0
    hourly_prices: int = 0

    def count(self, doc: dict) -> None:
        self.imported += 1
        self.by_source[doc["priceSource"] or "sans prix"] += 1
        tier = power_tier(doc["powerKw"])
        self.total_by_tier[tier] += 1
        if doc["pricePerKwh"] is not None:
            self.priced_by_tier[tier] += 1
        if doc["tariffHours"] is not None:
            self.hourly_tariffs += 1
        if doc["pricePerKwhRange"] is not None:
            self.hourly_prices += 1

    def lines(self) -> list[str]:
        lines = [f"charging_stations: {self.imported} points de charge importés ({self.rows} lignes lues)"]
        for source, n in sorted(self.by_source.items()):
            lines.append(f"  prix {source}: {n} ({_pct(n, self.imported)})")
        for _, tier in POWER_TIERS + ((None, UNKNOWN_POWER),):
            total = self.total_by_tier[tier]
            if total:
                lines.append(f"  {tier}: {self.priced_by_tier[tier]}/{total} avec prix ({_pct(self.priced_by_tier[tier], total)})")
        lines.append(
            f"  tarif selon l'heure: {self.hourly_tariffs} ({_pct(self.hourly_tariffs, self.imported)}),"
            f" dont prix au kWh variable: {self.hourly_prices}"
        )
        return lines


def power_tier(power_kw: float | None) -> str:
    if power_kw is None:
        return UNKNOWN_POWER
    return next(label for floor, label in POWER_TIERS if power_kw >= floor)


def import_charge_points(
    db: Database,
    rows: Iterable[dict],
    tariffs: dict[str, TariffSummary] | None,
    now: datetime | None = None,
) -> ImportReport:
    """Remplace `charging_stations` par le contenu de `rows`.

    `tariffs` à None (registre QualiCharge indisponible) : on reprend les
    tarifs QualiCharge déjà en base, pour ne pas faire disparaître d'un coup
    les prix de la charge rapide sur une panne de data.gouv.fr.
    """
    imported_at = now or naive_utc_now()
    collection = db[COLLECTION]
    if tariffs is None:
        tariffs = known_tariffs(collection)
    known = collection.count_documents({})

    report = ImportReport()
    seen: set[str] = set()
    batch: list[ReplaceOne] = []
    for row in rows:
        report.rows += 1
        charge_point_id = (row.get("id_pdc_itinerance") or "").strip()
        doc = parse_charge_point(row, imported_at, tariffs.get(charge_point_id))
        # La base dédoublonnée garde quelques doublons exacts : le premier compte.
        if doc is None or doc["_id"] in seen:
            continue
        seen.add(doc["_id"])
        report.count(doc)
        batch.append(ReplaceOne({"_id": doc["_id"]}, doc, upsert=True))
        if len(batch) >= BATCH_SIZE:
            collection.bulk_write(batch, ordered=False)
            batch = []
    if batch:
        collection.bulk_write(batch, ordered=False)

    if report.imported == 0 or report.imported < known * MIN_KEPT_RATIO:
        raise TruncatedFeedError(
            f"{report.imported} point(s) de charge exploitable(s) sur {report.rows} ligne(s), "
            f"pour {known} déjà connu(s) : suppression des anciens points refusée."
        )
    collection.delete_many({"importedAt": {"$ne": imported_at}})
    return report


def known_tariffs(collection: Collection) -> dict[str, TariffSummary]:
    """Tarifs QualiCharge déjà en base, au format de `fetch_tariffs`. Les frais
    ne viennent que de QualiCharge : un point qui en a en avait un tarif."""
    docs = collection.find(
        {
            "$or": [
                {"priceSource": PRICE_SOURCE_QUALICHARGE},
                {"fees.0": {"$exists": True}},
                {"tariffHours.0": {"$exists": True}},
            ]
        },
        {"pricePerKwh": 1, "priceSource": 1, "fees": 1, "tariffPeriods": 1, "tariffHours": 1},
    )
    return {doc["_id"]: _known_tariff(doc) for doc in docs}


def _known_tariff(doc: dict) -> TariffSummary:
    hours = tuple(doc.get("tariffHours") or ())
    return TariffSummary(
        price_per_kwh=doc.get("pricePerKwh") if doc.get("priceSource") == PRICE_SOURCE_QUALICHARGE else None,
        fees=tuple(Fee.from_document(fee) for fee in doc.get("fees") or []),
        periods=tuple(TariffPeriod.from_document(p) for p in doc.get("tariffPeriods") or []) if hours else (),
        hours=hours,
    )


def main() -> None:
    now = naive_utc_now()
    tariffs = _fetch_tariffs(now)
    with open_database() as db:
        report = import_charge_points(db, stream_rows(), tariffs, now=now)
    print("\n".join(report.lines()))


def _fetch_tariffs(now: datetime) -> dict[str, TariffSummary] | None:
    try:
        tariffs = fetch_tariffs(now)
    except (OSError, ValueError) as error:
        print(f"qualicharge: registre des tarifs indisponible ({error}), tarifs connus conservés")
        return None
    print(f"qualicharge: {len(tariffs)} point(s) de charge avec un tarif en vigueur")
    return tariffs


def _pct(part: int, whole: int) -> str:
    return f"{part / whole * 100:.1f} %" if whole else "–"


if __name__ == "__main__":
    main()
