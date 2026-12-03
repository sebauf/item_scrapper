#!/bin/bash
# Hook SessionStart : installe les dépendances des six composants dans une
# session cloud, pour que tests et typechecks marchent dès la première demande.
#
# Synchrone : la session attend la fin du script (pas de course entre un
# `npm test` et une installation encore en cours).
# Idempotent : chaque composant garde l'empreinte des fichiers qui décident de
# son installation, *dans* le dossier que l'installation remplit
# (node_modules/, .venv/) — l'empreinte disparaît avec les paquets. Le hook
# tourne aussi à chaque reprise, /clear et compaction : il n'y réinstalle rien.
set -euo pipefail

# Sessions cloud seulement : en local, chacun gère ses dépendances.
if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  exit 0
fi

cd "${CLAUDE_PROJECT_DIR:-$(dirname "$0")/../..}"

readonly SELF=.claude/hooks/session-start.sh
readonly NODE_PROJECTS=(scrapper backend frontend mcp e2e)
readonly VENV=pipeline/.venv
LOG_DIR=$(mktemp -d "${TMPDIR:-/tmp}/session-start.XXXXXX")
readonly LOG_DIR

# Empreinte à jour = rien à installer.
is_up_to_date() {
  sha256sum --check --status "$1" 2>/dev/null
}

# npm ci, comme la CI : n'écrit jamais package-lock.json (npm install peut le
# réécrire et laisser un diff parasite). Le navigateur de Playwright n'est pas
# téléchargé : les tests du scrapper sont des parseurs purs, sans navigateur.
install_node_project() {
  local dir=$1
  local hashes=$dir/node_modules/.session-start.sha256
  if is_up_to_date "$hashes"; then
    echo "$dir : à jour"
    return 0
  fi
  rm -f "$hashes"
  if ! (cd "$dir" && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci --no-audit --no-fund --loglevel=error) \
      >"$LOG_DIR/$dir.log" 2>&1; then
    echo "$dir : échec de npm ci" >&2
    tail -n 20 "$LOG_DIR/$dir.log" >&2
    return 1
  fi
  sha256sum "$SELF" "$dir/package.json" "$dir/package-lock.json" >"$hashes"
  echo "$dir : installé"
}

# Un venv plutôt que le Python système : celui-ci refuse pip (PEP 668).
# requirements-dev.txt inclut requirements.txt (-r) : les deux sont hachés.
install_pipeline() {
  local hashes=$VENV/.session-start.sha256
  if is_up_to_date "$hashes"; then
    echo "pipeline : à jour"
    return 0
  fi
  rm -f "$hashes"
  if ! { python3 -m venv "$VENV" &&
         "$VENV/bin/python" -m pip install --quiet --disable-pip-version-check \
           -r pipeline/requirements-dev.txt; } >"$LOG_DIR/pipeline.log" 2>&1; then
    echo "pipeline : échec de l'installation Python" >&2
    tail -n 20 "$LOG_DIR/pipeline.log" >&2
    return 1
  fi
  sha256sum "$SELF" pipeline/requirements.txt pipeline/requirements-dev.txt >"$hashes"
  echo "pipeline : installé"
}

# Les six installations en parallèle : indépendantes, et le cache npm supporte
# les accès concurrents.
pids=()
for dir in "${NODE_PROJECTS[@]}"; do
  install_node_project "$dir" &
  pids+=($!)
done
install_pipeline &
pids+=($!)

failed=0
for pid in "${pids[@]}"; do
  wait "$pid" || failed=1
done

# À chaque démarrage, installé ou non : `python` et `pytest` désignent le venv
# du pipeline pour toutes les commandes de la session.
if [ -n "${CLAUDE_ENV_FILE:-}" ] && [ -x "$VENV/bin/python" ]; then
  venv_path="$PWD/$VENV"
  if ! grep -qsF "$venv_path/bin" "$CLAUDE_ENV_FILE"; then
    {
      echo "export VIRTUAL_ENV=\"$venv_path\""
      echo "export PATH=\"$venv_path/bin:\$PATH\""
    } >>"$CLAUDE_ENV_FILE"
  fi
fi

exit "$failed"
