const counter = value => Number.isSafeInteger(value) && value >= 0;

// One discharge contributes at most one hit and one head hit, even when
// several shotgun pellets land. Never reconstruct these from local effects.
export function verifiedShots(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { shots, hits, head } = value;
  if (!counter(shots) || !counter(hits) || !counter(head) || hits > shots || head > hits) return null;
  return { shots, hits, head };
}
