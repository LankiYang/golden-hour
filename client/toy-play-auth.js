import { modalDialog } from "./ui/primitives.js";

const TOY_PLAY_AUTH_ERROR = "联机对战需要登录 B站并授权 Toy 身份。请在授权弹窗中完成登录与授权后重试。";
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function isLocalDevSession({ account = null, document = globalThis.document, location = globalThis.location } = {}) {
  if (account?.isToy) return false;
  if (document?.documentElement?.dataset?.localDev !== "1") return false;
  const hostname = String(location?.hostname || "").toLowerCase();
  if (!LOOPBACK_HOSTS.has(hostname)) return false;
  const apiOrigin = document?.documentElement?.dataset?.apiOrigin;
  if (apiOrigin) {
    try {
      if (!LOOPBACK_HOSTS.has(new URL(apiOrigin).hostname.toLowerCase())) return false;
    } catch {
      return false;
    }
  }
  return true;
}

export async function requireToyIdentity({ account, authorize, promptLogin, localDev = false }) {
  if (localDev && !account?.isToy) return "";
  if (!account?.isToy) throw Error(TOY_PLAY_AUTH_ERROR);
  if (account.onlineIdentityKey && account.state?.status !== "authorizing") {
    // A quiet exit may have had nothing to upload or verify. Recheck the
    // cached owner without restarting authorization or importing a profile.
    return account.verifyOnlineIdentity ? account.verifyOnlineIdentity() : account.onlineIdentityKey;
  }
  const state = await authorize({ explicit: true });
  const uid = account.onlineIdentityKey;
  if (!uid) {
    if (state?.loginRequired) promptLogin?.();
    throw Error(state?.message || TOY_PLAY_AUTH_ERROR);
  }
  return uid;
}

export function showBilibiliLoginPrompt(document = globalThis.document) {
  if (!document?.body) return false;
  const existing = document.getElementById("bilibili-login-required");
  if (existing) {
    existing.querySelector("a")?.focus();
    return true;
  }
  const returnURL = "https://www.bilibili.com/toy/golden-hour/index.html";
  const loginURL = `https://passport.bilibili.com/login?gourl=${encodeURIComponent(returnURL)}`;
  const { overlay, actions } = modalDialog({
    doc: document,
    id: "bilibili-login-required",
    titleId: "bilibili-login-title",
    className: "bilibili-login-overlay",
    dialogClassName: "bilibili-login-dialog",
    title: "登录 B站后继续",
    message: "联机对战需要登录 B站。单人训练无需登录。",
    actions: [
      { label: "登录 B站", primary: true, href: loginURL, target: "_blank", rel: "noopener noreferrer" },
      { label: "暂不登录" },
    ],
  });
  document.body.append(overlay);
  actions[0]?.focus?.();
  return true;
}

export { TOY_PLAY_AUTH_ERROR };
