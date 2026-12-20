import { NextResponse } from "next/server";
import { slugify } from "@/lib/traffic";

export const dynamic = "force-dynamic";

/** Short tracked link: thedebate.app/go/truthsocial opens the home page tagged with that source. */
export async function GET(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  const url = new URL(req.url);
  const to = new URL("/", url);
  for (const [k, v] of url.searchParams) to.searchParams.set(k, v); // keeps utm_campaign etc.
  const s = slugify(decodeURIComponent(slug));
  if (s) to.searchParams.set("src", s);
  return NextResponse.redirect(to, 307);
}
