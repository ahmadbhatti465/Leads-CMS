import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { col } from "@leadflow/db";

const credentialsSchema = z.object({
  email: z.email().transform((e) => e.toLowerCase()),
  password: z.string().min(1),
});

class InvalidLogin extends CredentialsSignin {
  code = "invalid_credentials";
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  session: { strategy: "jwt", maxAge: 30 * 24 * 60 * 60 },
  pages: { signIn: "/login" },
  trustHost: true,
  providers: [
    Credentials({
      credentials: { email: {}, password: {} },
      async authorize(raw) {
        const parsed = credentialsSchema.safeParse(raw);
        if (!parsed.success) throw new InvalidLogin();
        const email = parsed.data.email;
        const user = await col.users().findOne({ email });
        // Compare against a dummy hash when the user is unknown so timing doesn't leak which emails exist.
        const ok = await bcrypt.compare(
          parsed.data.password,
          user?.passwordHash ?? "$2b$12$8BDfA1Q3D8FX/IUmm93bUubKPyV.RJ8MebYx7/9YtGtEqMKTav.Fq",
        );
        if (!user || !ok) throw new InvalidLogin();
        return { id: user._id, email: user.email, name: user.name, sessionVersion: user.sessionVersion };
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
      const pathname = request?.nextUrl?.pathname;
      const isPublic = pathname === "/login" || pathname === "/setup";
      return isPublic || !!auth?.user;
    },
  },
});
