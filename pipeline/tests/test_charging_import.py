"""Import des bornes : registre QualiCharge, lignes IRVE, `charging_stations`.

Les lignes IRVE reprennent l'en-tête et des valeurs réelles de la base
consolidée du 08/12/2026 (colonnes utiles seulement, sans les contacts des
aménageurs). Aucun test n'appelle le réseau.
"""
import json
from datetime import datetime

import pytest

from src.fuel.charging import import_charging, qualicharge
from src.fuel.charging.import_charging import ImportReport, import_charge_points, known_tariffs, power_tier
from src.fuel.charging.irve import parse_charge_point
from src.fuel.charging.networks import normalize_network
from src.fuel.charging.ocpi import Fee, TariffSummary, summarize_tariff
from src.fuel.charging.qualicharge import parse_tariffs_csv
from src.fuel.import_stations import TruncatedFeedError

NOW = datetime(2026, 12, 8, 6, 13)


def irve_row(**overrides):
    """Un point de charge Allego de 50 kW, tel que la base IRVE le publie."""
    row = {
        "nom_operateur": "Allego",
        "nom_enseigne": "Klépierre",
        "id_station_itinerance": "FRALLPEVCARSVALDE",
        "nom_station": "VAL D'EUROPE EST",
        "adresse_station": "3 Cr De La Garonne, 77700 Serris",
        "coordonneesXY": "[2.78231, 48.85446]",
        "id_pdc_itinerance": "FRALLEGO7000101",
        "puissance_nominale": "50.0",
        "prise_type_ef": "false",
        "prise_type_2": "false",
        "prise_type_combo_ccs": "true",
        "prise_type_chademo": "false",
        "prise_type_autre": "false",
        "gratuit": "false",
        "tarification": "HPC 49cts/Kwh",
        "date_maj": "2026-03-05",
        "consolidated_longitude": "2.78231",
        "consolidated_latitude": "48.85446",
    }
    row.update(overrides)
    return row


def tesla_row(**overrides):
    """Un Superchargeur de 250 kW, sans texte de tarif — le cas courant."""
    return irve_row(
        **{
            "nom_operateur": "Tesla",
            "nom_enseigne": "Tesla",
            "id_station_itinerance": "FRTSLP29532",
            "nom_station": "Bailly-Romainvilliers, France",
            "adresse_station": "Avenue Johannes Gutenberg",
            "id_pdc_itinerance": "FRTSLE00032D",
            "puissance_nominale": "250.0",
            "tarification": "",
            "date_maj": "2026-11-06",
            "consolidated_longitude": "2.80001",
            "consolidated_latitude": "48.83665",
            **overrides,
        }
    )


# --- Enseigne ----------------------------------------------------------------


@pytest.mark.parametrize(
    "raw, expected",
    [
        ("TotalEnergies Charge Rapide", "TotalEnergies"),
        ("TotalEnergies - Metpark", "TotalEnergies"),
        ("IONITY GmbH IONITY Rousset", "Ionity"),
        ("Electra Bois-d'Arcy - E.Leclerc", "Electra"),
        ("Carrefour Energies by Allego - Chambourcy", "Carrefour Energies"),
        ("CARREFOUR", "Carrefour"),
        ("Allego - Lidl Salaise Sur Sanne", "Allego"),
        ("Lidl France", "Lidl"),
        ("LIDL", "Lidl"),
        ("TESLA SUPERCHARGER", "Tesla"),
        (" IZIVIA MAX", "Izivia"),
        ("Réseau de recharge du groupe Indigo", "Réseau de recharge du groupe Indigo"),
    ],
)
def test_ramene_l_enseigne_a_son_reseau(raw, expected):
    assert normalize_network(raw) == expected


@pytest.mark.parametrize("raw", [None, "", "  ", "1221", "465 - 2"])
def test_enseigne_vide_ou_sans_lettre(raw):
    assert normalize_network(raw) is None


# --- Ligne IRVE → document ----------------------------------------------------


def fee_doc(kind, price, after=None, until=None, battery=None, occupancy=None):
    return {
        "kind": kind,
        "price": price,
        "afterMinutes": after,
        "untilMinutes": until,
        "minBatteryPercent": battery,
        "minOccupancyPercent": occupancy,
    }


def test_document_d_un_point_de_charge_au_prix_lu_dans_le_texte():
    doc = parse_charge_point(irve_row(), NOW)

    assert doc == {
        "_id": "FRALLEGO7000101",
        "stationId": "FRALLPEVCARSVALDE",
        "stationName": "VAL D'EUROPE EST",
        "address": "3 Cr De La Garonne, 77700 Serris",
        "location": {"type": "Point", "coordinates": [2.78231, 48.85446]},
        "brand": "Klépierre",
        "operator": "Allego",
        "powerKw": 50.0,
        "connectors": ["ccs"],
        "free": False,
        "pricePerKwh": 0.49,
        "priceSource": "irve",
        "fees": [],
        "tariffPeriods": None,
        "tariffHours": None,
        "pricePerKwhRange": None,
        "feesVaryByHour": False,
        "tariffText": "HPC 49cts/Kwh",
        "tariffUrl": None,
        "updatedAt": datetime(2026, 3, 5),
        "importedAt": NOW,
    }


def test_le_tarif_qualicharge_prime_sur_le_texte():
    tariff = TariffSummary(price_per_kwh=0.55, fees=(Fee(kind="time", price=6.0, after_minutes=45),))

    doc = parse_charge_point(irve_row(), NOW, tariff)

    assert doc["pricePerKwh"] == 0.55
    assert doc["priceSource"] == "qualicharge"
    assert doc["fees"] == [fee_doc("time", 6.0, after=45)]
    assert doc["tariffText"] is None  # le texte contredirait souvent le tarif déclaré


def test_un_tarif_qualicharge_sans_prix_d_energie_laisse_le_texte_donner_le_prix():
    tariff = TariffSummary(price_per_kwh=None, fees=(Fee(kind="flat", price=1.0, after_minutes=None),))

    doc = parse_charge_point(irve_row(), NOW, tariff)

    assert (doc["pricePerKwh"], doc["priceSource"]) == (0.49, "irve")
    assert doc["fees"] == [fee_doc("flat", 1.0)]


def hourly_tariff():
    """Tarif réel de forme Tesla : 0,22 € la nuit, 0,53 € de 8 h à 21 h, plus
    des frais de congestion après 5 minutes gratuites."""
    return summarize_tariff(
        {
            "currency": "EUR",
            "tax_included": "YES",
            "elements": [
                {
                    "price_components": [{"type": "CONGESTION_TIME", "price": 0.0}],
                    "restrictions": {"max_duration": 300, "min_vehicle_soc": 80, "min_congestion_threshold": 85},
                },
                {
                    "price_components": [{"type": "CONGESTION_TIME", "price": 30.0}],
                    "restrictions": {"min_vehicle_soc": 80, "min_congestion_threshold": 85},
                },
                {
                    "price_components": [{"type": "ENERGY", "price": 0.53}],
                    "restrictions": {"start_time": "08:00", "end_time": "21:00"},
                },
                {"price_components": [{"type": "ENERGY", "price": 0.22}]},
            ],
        }
    )


def test_tarif_selon_l_heure_ecrit_sa_grille():
    doc = parse_charge_point(tesla_row(), NOW, hourly_tariff())

    congestion = fee_doc("congestion", 30.0, after=5, battery=80, occupancy=85)
    assert (doc["pricePerKwh"], doc["priceSource"]) == (0.53, "qualicharge")
    assert doc["fees"] == [congestion]
    assert doc["tariffPeriods"] == [
        {"pricePerKwh": 0.22, "fees": [congestion]},
        {"pricePerKwh": 0.53, "fees": [congestion]},
    ]
    assert len(doc["tariffHours"]) == 168
    assert doc["tariffHours"][:24] == [0] * 8 + [1] * 13 + [0] * 3
    assert doc["pricePerKwhRange"] == {"min": 0.22, "max": 0.53}
    assert doc["feesVaryByHour"] is False


def test_import_garde_la_grille_connue_si_le_registre_manque(db):
    tariffs = {"FRTSLE00032D": hourly_tariff()}
    import_charge_points(db, [tesla_row()], tariffs=tariffs, now=datetime(2026, 12, 7))
    first = db["charging_stations"].find_one({"_id": "FRTSLE00032D"})

    import_charge_points(db, [tesla_row()], tariffs=None, now=NOW)

    doc = db["charging_stations"].find_one({"_id": "FRTSLE00032D"})
    assert known_tariffs(db["charging_stations"]) == tariffs
    for field in ("pricePerKwh", "fees", "tariffPeriods", "tariffHours", "pricePerKwhRange", "feesVaryByHour"):
        assert doc[field] == first[field], field


def test_rapport_compte_les_tarifs_selon_l_heure():
    report = ImportReport(rows=1)
    report.count(parse_charge_point(tesla_row(), NOW, hourly_tariff()))

    assert report.lines()[-1] == "  tarif selon l'heure: 1 (100.0 %), dont prix au kWh variable: 1"


def test_sans_aucun_prix():
    doc = parse_charge_point(tesla_row(), NOW)

    assert (doc["pricePerKwh"], doc["priceSource"], doc["tariffText"]) == (None, None, None)
    assert doc["brand"] == "Tesla"
    assert doc["powerKw"] == 250.0


@pytest.mark.parametrize("power", ["0", "0.0", "", "abc", "-3"])
def test_une_puissance_nulle_ou_illisible_est_inconnue(power):
    assert parse_charge_point(irve_row(puissance_nominale=power), NOW)["powerKw"] is None


@pytest.mark.parametrize(
    "overrides",
    [
        {"id_pdc_itinerance": " "},
        {"consolidated_longitude": ""},
        {"consolidated_latitude": "123"},
        {"consolidated_longitude": "0", "consolidated_latitude": "0"},
    ],
)
def test_point_inexploitable(overrides):
    assert parse_charge_point(irve_row(**overrides), NOW) is None


# --- Registre QualiCharge -------------------------------------------------------


def tariff_csv(*rows):
    lines = ["raw,start,end,id_pdc_itinerance"]
    for raw, start, end, ids in rows:
        lines.append(",".join(_csv(v) for v in (json.dumps(raw), start, end, json.dumps(ids))))
    return "\n".join(lines) + "\n"


def _csv(value):
    return '"' + value.replace('"', '""') + '"'


def ocpi(price):
    return {
        "country_code": "FR",
        "party_id": "QCH",
        "id": "t1",
        "currency": "EUR",
        "tax_included": "YES",
        "elements": [{"price_components": [{"type": "ENERGY", "price": price}]}],
        "last_updated": "2026-12-01T00:00:00Z",
    }


def test_registre_tarif_en_vigueur_par_point_de_charge():
    text = tariff_csv(
        (ocpi(0.59), "2026-11-01 00:00:00+00", "", ["FRTSLE00032D", "FRTSLE00033D"]),
        (ocpi(0.79), "2026-12-01 00:00:00+00", "", ["FRTSLE00032D"]),  # plus récent
        (ocpi(0.39), "2026-01-01 00:00:00+00", "2026-06-01 00:00:00+00", ["FRIONE1"]),  # expiré
        (ocpi(0.99), "2027-01-01 00:00:00+00", "", ["FRIONE2"]),  # futur
    )

    tariffs = parse_tariffs_csv(text, NOW)

    assert {pdc: t.price_per_kwh for pdc, t in tariffs.items()} == {
        "FRTSLE00032D": 0.79,
        "FRTSLE00033D": 0.59,
    }


def test_registre_ligne_illisible_ignoree():
    text = "raw,start,end,id_pdc_itinerance\n" + '"pas du json","2026-11-01 00:00:00+00","","[""FRX""]"\n'

    assert parse_tariffs_csv(text, NOW) == {}


def test_registre_au_mauvais_format_leve():
    with pytest.raises(ValueError, match="colonnes absentes"):
        parse_tariffs_csv("tariff_id,price\nx,1\n", NOW)


def test_registre_vide_leve_pour_garder_les_tarifs_connus(monkeypatch):
    class Response:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def read(self):
            return b"raw,start,end,id_pdc_itinerance\n"

    monkeypatch.setattr(qualicharge, "urlopen", lambda *a, **k: Response())

    with pytest.raises(ValueError, match="vide"):
        qualicharge.fetch_tariffs(NOW)


# --- Import --------------------------------------------------------------------


def test_import_remplace_les_points_et_supprime_les_disparus(db):
    db["charging_stations"].insert_one({"_id": "FRDISPARU", "importedAt": datetime(2026, 12, 7)})
    db["charging_stations"].insert_one({"_id": "FRALLEGO7000101", "powerKw": 22.0})

    report = import_charge_points(db, [irve_row(), tesla_row()], tariffs={}, now=NOW)

    assert report.imported == 2
    ids = {d["_id"] for d in db["charging_stations"].find()}
    assert ids == {"FRALLEGO7000101", "FRTSLE00032D"}
    assert db["charging_stations"].find_one({"_id": "FRALLEGO7000101"})["powerKw"] == 50.0


def test_import_joint_le_tarif_qualicharge_par_identifiant(db):
    tariffs = {"FRTSLE00032D": TariffSummary(price_per_kwh=0.52, fees=())}

    import_charge_points(db, [tesla_row()], tariffs=tariffs, now=NOW)

    doc = db["charging_stations"].find_one({"_id": "FRTSLE00032D"})
    assert (doc["pricePerKwh"], doc["priceSource"]) == (0.52, "qualicharge")


def test_import_garde_les_tarifs_qualicharge_connus_si_le_registre_manque(db):
    tariffs = {"FRTSLE00032D": TariffSummary(price_per_kwh=0.52, fees=(Fee("time", 6.0, 45),))}
    import_charge_points(db, [tesla_row()], tariffs=tariffs, now=datetime(2026, 12, 7))

    import_charge_points(db, [tesla_row()], tariffs=None, now=NOW)

    doc = db["charging_stations"].find_one({"_id": "FRTSLE00032D"})
    assert (doc["pricePerKwh"], doc["priceSource"]) == (0.52, "qualicharge")
    assert doc["fees"] == [fee_doc("time", 6.0, after=45)]
    assert doc["importedAt"] == NOW


def test_tarifs_connus_ignore_les_prix_lus_dans_le_texte(db):
    import_charge_points(db, [irve_row()], tariffs={}, now=NOW)

    assert known_tariffs(db["charging_stations"]) == {}


def test_import_ignore_les_doublons_d_identifiant(db):
    report = import_charge_points(db, [irve_row(), irve_row(puissance_nominale="22")], tariffs={}, now=NOW)

    assert report.imported == 1
    assert db["charging_stations"].find_one()["powerKw"] == 50.0


def test_fichier_tronque_ne_supprime_rien(db):
    db["charging_stations"].insert_many(
        [{"_id": f"FROLD{i}", "importedAt": datetime(2026, 12, 7)} for i in range(5)]
    )

    with pytest.raises(TruncatedFeedError):
        import_charge_points(db, [irve_row()], tariffs={}, now=NOW)

    assert db["charging_stations"].count_documents({"_id": {"$regex": "^FROLD"}}) == 5


def test_fichier_vide_sur_base_vide_leve(db):
    with pytest.raises(TruncatedFeedError):
        import_charge_points(db, [], tariffs={}, now=NOW)


@pytest.mark.parametrize(
    "power, tier",
    [(None, "puissance inconnue"), (7.4, "< 22 kW"), (22.0, "22–49 kW"), (50.0, "50–149 kW"), (150.0, "≥ 150 kW")],
)
def test_paliers_de_puissance_du_rapport(power, tier):
    assert power_tier(power) == tier


def test_rapport_de_couverture():
    report = ImportReport(rows=2)
    report.count(parse_charge_point(irve_row(), NOW))
    report.count(parse_charge_point(tesla_row(), NOW))

    assert report.lines() == [
        "charging_stations: 2 points de charge importés (2 lignes lues)",
        "  prix irve: 1 (50.0 %)",
        "  prix sans prix: 1 (50.0 %)",
        "  ≥ 150 kW: 0/1 avec prix (0.0 %)",
        "  50–149 kW: 1/1 avec prix (100.0 %)",
        "  tarif selon l'heure: 0 (0.0 %), dont prix au kWh variable: 0",
    ]


def test_point_d_entree_sans_registre_garde_les_tarifs_connus(db, monkeypatch, capsys):
    """`main` tel que le DAG le lance, réseau et base bouchonnés."""

    def unreachable(now):
        raise OSError("data.gouv.fr injoignable")

    class Database:
        def __enter__(self):
            return db

        def __exit__(self, *exc):
            return False

    monkeypatch.setattr(import_charging, "fetch_tariffs", unreachable)
    monkeypatch.setattr(import_charging, "stream_rows", lambda: iter([irve_row(), tesla_row()]))
    monkeypatch.setattr(import_charging, "open_database", Database)

    import_charging.main()

    out = capsys.readouterr().out
    assert "tarifs connus conservés" in out
    assert "charging_stations: 2 points de charge importés" in out
    assert db["charging_stations"].count_documents({}) == 2
