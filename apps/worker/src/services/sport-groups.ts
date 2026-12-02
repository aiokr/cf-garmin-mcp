import type { SportGroup } from "../../../../packages/shared/src";

export const heatmapSportCategory = `CASE
  WHEN instr(lower(a.sport_type),'running')>0 THEN 'running'
  WHEN instr(lower(a.sport_type),'swimming')>0 THEN 'swimming'
  WHEN instr(lower(a.sport_type),'cycling')>0 OR instr(lower(a.sport_type),'biking')>0 THEN 'cycling'
  WHEN instr(lower(a.sport_type),'hiking')>0 OR instr(lower(a.sport_type),'walking')>0 THEN 'hiking'
  WHEN instr(lower(a.sport_type),'strength')>0 OR lower(a.sport_type)='weight_training' THEN 'strength'
  ELSE 'other' END`;

// Keep each activity in exactly one group, including Garmin subtypes.
export const sportGroupExpression = `CASE
  WHEN instr(lower(a.sport_type),'running')>0 THEN 'running'
  WHEN instr(lower(a.sport_type),'swimming')>0 THEN 'swimming'
  WHEN instr(lower(a.sport_type),'hiking')>0 OR instr(lower(a.sport_type),'walking')>0 THEN 'hiking'
  WHEN instr(lower(a.sport_type),'cycling')>0 OR instr(lower(a.sport_type),'biking')>0 THEN 'cycling'
  WHEN instr(lower(a.sport_type),'strength')>0 OR lower(a.sport_type)='weight_training' THEN 'strength'
  ELSE 'other' END`;

export function sportGroupClause(group: SportGroup | null) {
  return group === null || group === "all"
    ? "1=1"
    : `(${sportGroupExpression})='${group}'`;
}
