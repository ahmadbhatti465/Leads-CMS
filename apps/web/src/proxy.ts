// Optimistic auth check: unauthenticated visitors are redirected to /login.
// Every page, route handler and server action still verifies the session itself.
export { auth as proxy } from "@/auth";

export const config = {
  // Skip Next internals, static files and the Auth.js API.
  matcher: ["/((?!api/auth|_next/static|_next/image|favicon.ico|icon.svg|manifest.webmanifest|icons/).*)"],
};
