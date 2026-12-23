import { prisma } from "@/lib/prisma";
import { clearAttempts, countAttempt } from "@/lib/auth/login-throttle";
import { knownBrowserId, rememberBrowser } from "@/lib/auth/known-browser";
import { hashPassword, UNUSABLE_HASH, verifyPassword } from "@/lib/auth/password";
import {
  clearSessionCookie,
  createSession,
  deleteSession,
  getSessionByToken,
  getSessionTokenFromCookies,
  isRememberedSession,
  setSessionCookie,
} from "@/lib/auth/session";
import { countUsers, getCurrentUser } from "@/lib/auth/current-user";
import { NEW_ACCOUNT_NOTIFICATION_SETTINGS } from "@/lib/repositories/notifications";
import { assertNewPassword } from "@/lib/validations/password";

const USERNAME_RE = /^[a-zA-Z0-9_-]{3,32}$/;

function internalEmail(username: string) {
  return `${username.toLowerCase()}@smart-garage.local`;
}

export async function registerUser(input: {
  username: string;
  password: string;
  displayName?: string;
}) {
  const username = input.username.trim().toLowerCase();
  if (!USERNAME_RE.test(username)) {
    throw new Error("INVALID_USERNAME");
  }
  assertNewPassword(input.password);

  const existing = await prisma.user.findUnique({ where: { username } });
  if (existing) throw new Error("USERNAME_TAKEN");

  const userCount = await countUsers();
  const passwordHash = await hashPassword(input.password);

  const user = await prisma.user.create({
    data: {
      username,
      email: internalEmail(username),
      passwordHash,
      displayName: input.displayName?.trim() || username,
      role: userCount === 0 ? "ADMIN" : "USER",
      preferences: {
        create: {},
      },
      notificationSettings: {
        create: NEW_ACCOUNT_NOTIFICATION_SETTINGS,
      },
    },
  });

  const token = await createSession(user.id, true);
  await setSessionCookie(token, true);
  await rememberBrowser(user);
  await prisma.user.update({
    where: { id: user.id },
    data: { lastLoginAt: new Date() },
  });

  return user;
}

export async function loginUser(input: {
  username: string;
  password: string;
  rememberMe?: boolean;
}) {
  const username = input.username.trim().toLowerCase();
  const found = await prisma.user.findUnique({ where: { username } });
  // Browsers that signed in before have their own counter, so someone else
  // guessing this name cannot keep them out.
  const browserId = await knownBrowserId(found);
  const scope = browserId ? "browser" : "name";
  const key = browserId ? `${found?.id}:${browserId}` : username;
  countAttempt(scope, key);

  const user = found?.isActive ? found : null;
  const valid = await verifyPassword(input.password, user?.passwordHash ?? UNUSABLE_HASH);
  if (!user || !valid) throw new Error("INVALID_CREDENTIALS");

  const remember = input.rememberMe === true;
  const token = await prisma.$transaction(async (tx) => {
    // Checked again as part of the write: the password may have been changed or
    // the account disabled since the check, and that has to end this login too.
    const { count } = await tx.user.updateMany({
      where: { id: user.id, passwordHash: user.passwordHash, isActive: true },
      data: { lastLoginAt: new Date() },
    });
    if (count === 0) throw new Error("INVALID_CREDENTIALS");
    return createSession(user.id, remember, tx);
  });
  clearAttempts(scope, key);
  await setSessionCookie(token, remember);
  await rememberBrowser(user);

  return user;
}

export async function logoutUser() {
  const token = await getSessionTokenFromCookies();
  if (token) {
    await deleteSession(token);
  }
  await clearSessionCookie();
}

/** The signed-in user together with the session of this browser. */
async function requireCurrentSession() {
  const current = await getCurrentUser();
  const token = current && (await getSessionTokenFromCookies());
  const session = token ? await getSessionByToken(token) : null;
  if (!session) throw new Error("UNAUTHORIZED");
  return session;
}

/** Ends every session of the user, this one included, and starts a new one here. */
export async function changePassword(input: {
  currentPassword: string;
  newPassword: string;
  repeatPassword: string;
}) {
  const session = await requireCurrentSession();
  const { user } = session;
  assertNewPassword(input.newPassword);
  if (input.newPassword !== input.repeatPassword) throw new Error("PASSWORD_MISMATCH");

  countAttempt("password", user.id);
  if (!(await verifyPassword(input.currentPassword, user.passwordHash))) {
    throw new Error("INVALID_CREDENTIALS");
  }

  const passwordHash = await hashPassword(input.newPassword);
  const remember = isRememberedSession(session);
  const token = await prisma.$transaction(async (tx) => {
    // This session may have been ended by another device in the meantime.
    const { count: own } = await tx.session.deleteMany({ where: { id: session.id } });
    if (own === 0) throw new Error("UNAUTHORIZED");
    const { count } = await tx.user.updateMany({
      where: { id: user.id, passwordHash: user.passwordHash, isActive: true },
      data: { passwordHash },
    });
    if (count === 0) throw new Error("INVALID_CREDENTIALS");
    await tx.session.deleteMany({ where: { userId: user.id } });
    return createSession(user.id, remember, tx);
  });
  clearAttempts("password", user.id);
  await setSessionCookie(token, remember);
  await rememberBrowser({ id: user.id, passwordHash });
}

export async function signOutOtherSessions() {
  const session = await requireCurrentSession();
  await prisma.session.deleteMany({
    where: { userId: session.userId, id: { not: session.id } },
  });
}

export async function getAccountSecurity() {
  const session = await requireCurrentSession();
  return {
    otherSessions: await prisma.session.count({
      where: { userId: session.userId, id: { not: session.id }, expiresAt: { gt: new Date() } },
    }),
    hasSso: session.user.oidcSubject !== null,
  };
}

export async function listUsersForAdmin() {
  return prisma.user.findMany({
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      username: true,
      displayName: true,
      role: true,
      isActive: true,
      createdAt: true,
      lastLoginAt: true,
      _count: { select: { vehicles: true } },
    },
  });
}

export async function setUserActive(userId: string, isActive: boolean) {
  await prisma.$transaction(async (tx) => {
    // Write first, then count: two admins disabling each other run one after the other.
    const user = await tx.user.update({ where: { id: userId }, data: { isActive } });
    if (isActive) return;
    if (user.role === "ADMIN") {
      const admins = await tx.user.count({ where: { role: "ADMIN", isActive: true } });
      if (admins === 0) throw new Error("LAST_ADMIN");
    }
    await tx.session.deleteMany({ where: { userId } });
  });
}

export async function createUserByAdmin(input: {
  username: string;
  password: string;
  displayName?: string;
}) {
  const username = input.username.trim().toLowerCase();
  if (!/^[a-zA-Z0-9_-]{3,32}$/.test(username)) {
    throw new Error("INVALID_USERNAME");
  }
  assertNewPassword(input.password);

  const existing = await prisma.user.findUnique({ where: { username } });
  if (existing) throw new Error("USERNAME_TAKEN");

  const passwordHash = await hashPassword(input.password);

  return prisma.user.create({
    data: {
      username,
      email: internalEmail(username),
      passwordHash,
      displayName: input.displayName?.trim() || username,
      role: "USER",
      preferences: { create: {} },
      notificationSettings: { create: NEW_ACCOUNT_NOTIFICATION_SETTINGS },
    },
  });
}
