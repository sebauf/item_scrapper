"""Bornes de recharge : importe chaque matin la base nationale des points de
recharge et leurs tarifs dans `charging_stations` (cf.
pipeline/src/fuel/charging/import_charging.py).

Une seule tâche, `import_charging_stations`, dans l'image du pipeline :

1. registre des tarifs QualiCharge (data.gouv.fr, régénéré vers 2 h UTC) —
   s'il manque, les tarifs déjà connus sont gardés ;
2. Base nationale consolidée IRVE, données statiques (transport.data.gouv.fr,
   régénérée vers 3 h UTC, ~130 Mo, ~180 000 points de charge), lue au fil du
   téléchargement ;
3. remplacement des points de charge, suppression des disparus derrière le
   garde-fou « moins de la moitié des points connus ».

Séparé de `fuel_prices_dag`, et volontairement :

- **rythme** : ce sont des données statiques, régénérées une fois par nuit.
  Les relire toutes les 30 minutes coûterait 130 Mo par passage pour rien ;
- **indépendance** : une panne de transport.data.gouv.fr ne doit pas bloquer
  les prix des carburants, et inversement ;
- **pas de dépendance aux modèles de rupture** : l'électricité n'a ni
  historique de rupture, ni alerte.

Horaire : 6 h 13 heure de Paris (5 h 13 UTC l'hiver), après les deux
régénérations nocturnes, à une minute choisie pour ne pas tomber à l'heure
pile. Pas de rattrapage : seul le dernier fichier compte.
"""
from datetime import timedelta

import pendulum
from airflow import DAG

from pipeline_tasks import REGISTRY, build_task

default_args = {
    "owner": "airflow",
    "retries": 2,
    # Un fichier en cours de régénération ou un serveur en maintenance : on
    # retente un peu plus tard plutôt que d'attendre le lendemain.
    "retry_delay": timedelta(minutes=20),
    # ~1 min en temps normal (téléchargement + 180 000 remplacements par lots
    # de 5 000). Au-delà, le serveur source est en difficulté.
    "execution_timeout": timedelta(minutes=20),
}

with DAG(
    dag_id="ev_charging_dag",
    description="Base IRVE + tarifs QualiCharge -> charging_stations (bornes de recharge)",
    default_args=default_args,
    schedule="13 6 * * *",
    start_date=pendulum.datetime(2026, 1, 1, tz="Europe/Paris"),
    catchup=False,
    # Deux imports concurrents se supprimeraient mutuellement leurs points
    # (chacun efface ce qui ne porte pas son propre `importedAt`).
    max_active_runs=1,
    tags=["carburants", "électricité", "pipeline"],
) as dag:
    build_task(
        "import_charging_stations",
        image=f"{REGISTRY}-pipeline:main",
        command=["python", "-m", "src.fuel.charging.import_charging"],
        pod_prefix="ev-charging",
    )
