/**
 * Heure de la semaine à laquelle on lit le tarif d'une borne de recharge.
 *
 * L'import (pipeline/src/fuel/charging/ocpi.py) écrit, pour un tarif qui change
 * selon l'heure, une grille de 168 cases : jour (lundi = 0) × 24 + heure, en
 * **heure de Paris** — OCPI exprime ses plages horaires dans l'heure locale du
 * lieu. Le backend lit la case de l'heure de la requête : pas d'appel externe,
 * c'est un calcul.
 */
export const TARIFF_TIME_ZONE = 'Europe/Paris';

export const HOURS_PER_WEEK = 7 * 24;

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const PARIS_CLOCK = new Intl.DateTimeFormat('en-GB', {
  timeZone: TARIFF_TIME_ZONE,
  weekday: 'short',
  hour: '2-digit',
  hourCycle: 'h23',
});

/** Case de la grille tarifaire qui contient l'instant `at`. */
export function tariffHourSlot(at: Date): number {
  const parts = PARIS_CLOCK.formatToParts(at);
  const day = WEEKDAYS.indexOf(parts.find((part) => part.type === 'weekday')?.value ?? '');
  const hour = Number(parts.find((part) => part.type === 'hour')?.value);
  if (day < 0 || !Number.isInteger(hour)) {
    throw new Error(`heure de Paris illisible pour ${at.toISOString()}`);
  }
  return day * 24 + hour;
}
