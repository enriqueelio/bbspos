import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { compare } from "bcryptjs";
import { prisma } from "@bbspos/db";
import type { Role } from "@bbspos/types";
import {
  hasOrderAccess,
  isAuthorizedUserSnapshot,
} from "@/lib/session-access";

export const authOptions: NextAuthOptions = {
  session: {
    strategy: "jwt",
  },
  pages: {
    signIn: "/login",
  },
  cookies: {
    sessionToken: {
      name:
        process.env.NODE_ENV === "production"
          ? "mesero.session-token"
          : "mesero.session-token.dev",
      options: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: process.env.NODE_ENV === "production",
      },
    },
  },
  providers: [
    CredentialsProvider({
      name: "Credenciales",
      credentials: {
        username: { label: "Usuario", type: "text" },
        password: { label: "Contraseña", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.username || !credentials?.password) {
          return null;
        }

        const user = await prisma.user.findUnique({
          where: { username: credentials.username.toLowerCase() },
        });

        if (!user || !user.active || !hasOrderAccess(user.role)) {
          return null;
        }

        const valid = await compare(credentials.password, user.password);
        if (!valid) {
          return null;
        }

        return {
          id: user.id,
          name: user.name,
          role: user.role as Role,
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.role = (user as { role?: Role }).role;
        return token;
      }
      const userId = typeof token.id === "string" ? token.id : null;
      if (!userId) {
        delete token.id;
        delete token.role;
        return token;
      }
      const dbUser = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, role: true, active: true },
      });
      if (!isAuthorizedUserSnapshot(dbUser)) {
        delete token.id;
        delete token.role;
        return token;
      }
      token.role = dbUser!.role as Role;
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        const user = session.user as { id?: string; role?: Role };
        if (token.id && hasOrderAccess(token.role)) {
          user.id = token.id as string;
          user.role = token.role as Role;
        } else {
          delete user.id;
          delete user.role;
        }
      }
      return session;
    },
  },
  secret: process.env.NEXTAUTH_SECRET,
};
