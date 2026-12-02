import { clerkMiddleware } from "@clerk/nextjs/server";

// Clerk attaches the session to every request. Data access is enforced in Convex
// functions, so no route is blocked here.
export default clerkMiddleware();

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
