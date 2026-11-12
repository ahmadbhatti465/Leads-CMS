import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@leadflow/db";
import { clientIp, FailureLimiter } from "@/lib/rate-limit";

const credentialsSchema = z.object({
  email: z.email().transform((e) => e.toLowerCase()),
  password: z.string().min(1),
});

class InvalidLogin extends CredentialsSignin {
  code = "invalid_credentials";
}

export class TooManyAttempts extends CredentialsSignin {
  code = "rate_limited";
}

// Password guessing: 5 wrong passwords for one account from one IP, or 20 from one IP in total, then a
// 15-minute pause for that IP. Counting per account *and* IP means a stranger who knows your email can
// lock out only themselves, not you; bcrypt (cost 12) keeps guessing from many IPs slow.
const WINDOW = 15 * 60_000;
const byAccountAndIp = new FailureLimiter(5, WINDOW);
const byIp = new FailureLimiter(20, WINDOW);

export const { handlers, auth, signIn, signOut } = NextAuth({
  session: { strategy: "jwt", maxAge: 30 * 24 * 60 * 60 },
  pages: { signIn: "/login" },
  trustHost: true,
  providers: [
    Credentials({
      credentials: { email: {}, password: {} },
      async authorize(raw, request) {
        const parsed = credentialsSchema.safeParse(raw);
        if (!parsed.success) throw new InvalidLogin();
        const ip = clientIp(request?.headers);
        const email = parsed.data.email;
        const accountKey = `${email}|${ip}`;
        if (byAccountAndIp.blocked(accountKey) || byIp.blocked(ip)) throw new TooManyAttempts();
        const user = await prisma.user.findUnique({ where: { email } });
        // Compare against a dummy hash when the user is unknown so timing doesn't leak which emails exist.
        const ok = await bcrypt.compare(
          parsed.data.password,
          user?.passwordHash ?? "$2b$12$8BDfA1Q3D8FX/IUmm93bUubKPyV.RJ8MebYx7/9YtGtEqMKTav.Fq",
        );
        if (!user || !ok) {
          byAccountAndIp.fail(accountKey);
          byIp.fail(ip);
          throw new InvalidLogin();
        }
        byAccountAndIp.reset(accountKey);
        return { id: user.id, email: user.email, name: user.name, sessionVersion: user.sessionVersion };
      },
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      if (user?.id) {
        token.uid = user.id;
        // Compared with User.sessionVersion on every request (lib/session.ts): a password change bumps it.
        token.sv = (user as { sessionVersion?: number }).sessionVersion ?? 0;
      }
      return token;
    },
    session({ session, token }) {
      if (token.uid) session.user.id = token.uid as string;
      session.sessionVersion = typeof token.sv === "number" ? token.sv : 0;
      return session;
    },
    authorized({ auth, request }) {
      const { pathname } = request.nextUrl;
      const isPublic = pathname === "/login" || pathname === "/setup";
      return isPublic || !!auth?.user;
    },
  },
});
