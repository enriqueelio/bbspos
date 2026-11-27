import { withAuth } from "next-auth/middleware";
import { Role } from "@bbspos/types";

export default withAuth({
  callbacks: {
    authorized({ token }) {
      if (!token) return false;
      const role = token.role ?? Role.CAJERO;
      return role === Role.ADMIN || role === Role.SUPER_ADMIN;
    },
  },
  pages: {
    signIn: "/login",
  },
});

export const config = {
  matcher: [
    "/((?!login|api/auth|api/reports|_next/static|_next/image|favicon.ico|manifest.json|sw.js|icon).*)",
  ],
};
