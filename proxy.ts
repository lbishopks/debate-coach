import { clerkMiddleware } from "@clerk/nextjs/server";

// Lets every page and API route know who is signed in (Clerk).
export default clerkMiddleware();

export const config = {
  matcher: ["/((?!_next|.*\\..*).*)", "/(api|trpc)(.*)"],
};
