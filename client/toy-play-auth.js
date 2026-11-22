const TOY_PLAY_AUTH_ERROR = "游玩《随时随地COD》需要登录 B站并授权 Toy 身份。请在授权弹窗中完成登录与授权后重试。";

export async function requireToyIdentity({ account, authorize }) {
  if (!account?.isToy) throw Error(TOY_PLAY_AUTH_ERROR);
  const state = await authorize({ explicit: true });
  const uid = account.onlineIdentityKey;
  if (!uid) throw Error(state?.message || TOY_PLAY_AUTH_ERROR);
  return uid;
}

export { TOY_PLAY_AUTH_ERROR };
