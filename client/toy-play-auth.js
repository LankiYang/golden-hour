import { modalDialog } from "./ui/primitives.js";

const TOY_PLAY_AUTH_ERROR = "游玩《随时随地COD》需要登录 B站并授权 Toy 身份。请在授权弹窗中完成登录与授权后重试。";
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

export async function autoAuthorizeToyIdentity({ account, authorize, promptLogin }) {
  if (!account?.isToy || account.onlineIdentityKey && account.state?.status !== "authorizing") return account?.state;
  const state = await authorize({ explicit: false });
  if (!account.onlineIdentityKey && state?.loginRequired) promptLogin?.();
  return state;
}

export async function requireToyIdentity({ account, authorize, promptLogin, localDev = false }) {
  if (localDev && !account?.isToy) return "";
  if (!account?.isToy) throw Error(TOY_PLAY_AUTH_ERROR);
  if (account.onlineIdentityKey && account.state?.status !== "authorizing") return account.onlineIdentityKey;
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
    message: "《随时随地COD》需要 B站账号身份。登录完成后回到本页，再次点击开始或加入。",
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
