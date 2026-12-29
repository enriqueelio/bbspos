import { withAuth } from "next-auth/middleware";
import { hasOrderAccess } from "@/lib/session-access";

const sessionCookie = {
  name:
    process.env.NODE_ENV === "production"
      ? "mesero.session-token"
      : "mesero.session-token.dev",
  options: {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: process.env.NODE_ENV === "production",
  },
};

export default withAuth({
  cookies: {
    sessionToken: sessionCookie,
  },
  callbacks: {
    authorized({ token }) {
      if (!token || typeof token.id !== "string" || !token.id) return false;
      return hasOrderAccess(token.role);
    },
  },
  pages: {
    signIn: "/login",
  },
});

export const config = {
  matcher: [
    "/((?!login|api/auth|api/alita-sauces|manifest\\.json|icon[^/]*\\.(?:png|svg)|_next/static|_next/image|favicon\\.ico|sw\\.js).*)",
  ],
};
