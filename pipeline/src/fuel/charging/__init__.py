"""Bornes de recharge : l'électricité comme « carburant » de la page carburants.

Un import quotidien, séparé de celui des stations-service (DAG
`ev_charging_dag`), écrit **un document par point de charge** dans
`charging_stations`, sa seule collection :

- `irve` : la Base nationale consolidée des IRVE (données statiques) —
  emplacement, puissance, prises, enseigne, texte libre du tarif ;
- `qualicharge` + `ocpi` : le registre des tarifs structurés (format OCPI) que
  les opérateurs déclarent à QualiCharge pour la réglementation AFIR — la
  source du prix au kWh quand elle existe ;
- `tariff_text` : à défaut, le prix lu dans le texte libre de l'IRVE ;
- `networks` : l'enseigne, ramenée à un libellé par réseau ;
- `import_charging` : la tâche (`python -m src.fuel.charging.import_charging`).

L'électricité n'entre **pas** dans `src.fuel.fuels.FUELS` : cette liste encode
la variable `fuel` des modèles de rupture, et l'import des stations-service,
les alertes et les profils en dépendent. Aucune de ces fonctions n'a de sens
pour une borne (pas d'historique de rupture, pas de favori).
"""
