// Scope the policy to the actual input instance. Menus and native training
// recover their defaults when a room releases that instance.
const roomPolicies = new WeakMap();
const nativeActions = Object.freeze({
  grenade: true, k9: true, dive: true, interact: false, holdCrouch: false,
});
const gated = ['grenade', 'k9', 'dive', 'interact'];

export function actionsFor(input) {
  return roomPolicies.get(input) ?? nativeActions;
}

export function setRoomActions(input, allowed, body = globalThis.document?.body) {
  const previous = roomPolicies.get(input);
  if (previous && gated.every(key => previous[key] === allowed.includes(key))) return;
  const actions = { holdCrouch: true };
  for (const key of gated) actions[key] = allowed.includes(key);
  roomPolicies.set(input, Object.freeze(actions));
  // The stylesheet only consumes this projection. Input never reads it.
  if (body?.dataset) body.dataset.disabledActions = gated.filter(id => !actions[id]).join(' ');
}

export function restoreNativeActions(input, body = globalThis.document?.body) {
  roomPolicies.delete(input);
  if (body?.dataset) delete body.dataset.disabledActions;
}
