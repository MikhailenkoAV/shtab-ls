import type { CertificationRecord } from "./personal-files";
import type { PersonalDocumentDefinition } from "./pilot-profile-rules";
import { certificationHistoryKey, getExpiryState, latestCertificationRecords } from "./personal-files-rules.ts";

const normalize = (value: string) => value.toLocaleLowerCase("ru-RU").replaceAll("ё", "е").replace(/[^a-zа-я0-9]+/g, " ").trim();
export const familyLabels = { flight_training: "Лётная", periodic_training: "Периодическая" } as const;
type Family = keyof typeof familyLabels;
type Person = { id: string; name: string; active: boolean };

function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function trainingAttention(people: Person[], records: CertificationRecord[], definitions: PersonalDocumentDefinition[], todayIso: string) {
  const peopleById = new Map(people.filter((person) => person.active).map((person) => [person.id, person.name]));
  const known = definitions.flatMap((definition) => definition.group === "flight_training" || definition.group === "periodic_training"
    ? [{ name: normalize(definition.name), family: definition.group as Family, hasValidity: Boolean(definition.validityDays || definition.validityMonths || Object.values(definition.validityByOperatorMonths ?? {}).some(Boolean)) }] : []);
  const buckets = new Map<string, CertificationRecord[]>();
  const upcoming = new Map<string, CertificationRecord>();
  const metadata = new Map<string, { family: Family; reviewMissing: boolean }>();
  for (const record of records) {
    if (!peopleById.has(record.personId)) continue;
    const category = normalize(record.category);
    const title = normalize(`${record.certificationType} ${record.documentType}`);
    const exact = known.filter((definition) => definition.name && ` ${title} `.includes(` ${definition.name} `));
    const groups = new Set(exact.map((d) => d.family));
    const family = category === "летная подготовка" ? "flight_training"
      : category === "периодическая подготовка" ? "periodic_training"
      : groups.size === 1 ? [...groups][0] : undefined;
    if (!family || !title) continue;
    const reviewMissing = exact.some((definition) => definition.family === family && definition.hasValidity)
      && Boolean(record.issuedDate || record.startDate || record.number)
      && !/бессроч|без срок/.test(normalize(`${record.documentType} ${record.documentAvailable} ${record.note}`));
    if (!record.endDate && !(record.issuedDate || record.startDate || record.number)) continue;
    const key = `${family}|${normalize(record.operator ?? "")}`;
    // Future starts never replace the currently effective history record.
    // Keep the first scheduled replacement in the same scope for the
    // dashboard-only check for uninterrupted calendar-day coverage.
    if (isCalendarDate(record.startDate) && record.startDate > todayIso) {
      const renewalKey = `${key}|${certificationHistoryKey(record)}`;
      const next = upcoming.get(renewalKey);
      if (!next || record.startDate < next.startDate || (record.startDate === next.startDate && record.id > next.id)) {
        upcoming.set(renewalKey, record);
      }
      continue;
    }
    const bucket = buckets.get(key) ?? [];
    bucket.push(record);
    buckets.set(key, bucket);
    metadata.set(record.id, { family, reviewMissing });
  }
  const today = new Date(`${todayIso}T12:00:00`);
  return [...buckets.values()].flatMap((bucket) => latestCertificationRecords(bucket)).flatMap((record) => {
    const state = metadata.get(record.id);
    if (!state || (!record.endDate && !state.reviewMissing)) return [];
    const expiry = isCalendarDate(record.endDate) ? getExpiryState(record, today) : null;
    if (expiry?.level === "valid") return [];
    const days = expiry?.days ?? null;
    // The old record still applies today. Only hide its impending expiry when
    // the next explicitly dated renewal extends it without a calendar-day gap.
    if (days !== null && days >= 0 && (!record.startDate || isCalendarDate(record.startDate))) {
      const renewal = upcoming.get(`${state.family}|${normalize(record.operator ?? "")}|${certificationHistoryKey(record)}`);
      const nextDay = new Date(`${record.endDate}T12:00:00Z`);
      nextDay.setUTCDate(nextDay.getUTCDate() + 1);
      if (renewal && isCalendarDate(renewal.endDate) && renewal.endDate > record.endDate
          && renewal.startDate <= nextDay.toISOString().slice(0, 10)) return [];
    }
    return [{ record, family: state.family, name: peopleById.get(record.personId) ?? "", days }];
  }).sort((a, b) => (a.days ?? Infinity) - (b.days ?? Infinity) || a.name.localeCompare(b.name, "ru-RU"));
}
