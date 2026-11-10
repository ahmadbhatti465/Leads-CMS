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

// Password guessing: 5 wrong passwords per account, or 20 per IP, then a 15-minute pause.
const WINDOW = 15 * 60_000;
const byEmail = new FailureLimiter(5, WINDOW);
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
        if (byEmail.blocked(email) || byIp.blocked(ip)) throw new TooManyAttempts();
        const user = await prisma.user.findUnique({ where: { email } });
        // Compare against a dummy hash when the user is unknown so timing doesn't leak which emails exist.
        const ok = await bcrypt.compare(
          parsed.data.password,
          user?.passwordHash ?? "$2b$12$8BDfA1Q3D8FX/IUmm93bUubKPyV.RJ8MebYx7/9YtGtEqMKTav.Fq",
        );
        if (!user || !ok) {
          byEmail.fail(email);
          byIp.fail(ip);
          throw new InvalidLogin();
        }
        byEmail.reset(email);
        return { id: user.id, email: user.email, name: user.name };
      },
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      if (user?.id) token.uid = user.id;
      return token;
    },
    session({ session, token }) {
      if (token.uid) session.user.id = token.uid as string;
      return session;
    },
    authorized({ auth, request }) {
      const { pathname } = request.nextUrl;
      const isPublic = pathname === "/login" || pathname === "/setup";
      return isPublic || !!auth?.user;
    },
  },
});
