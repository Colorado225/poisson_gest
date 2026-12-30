import { NextResponse } from "next/server";
import { getDb } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { eq } from "drizzle-orm";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { event, user } = body;

    if (event === "user.created" || event === "user.updated") {
      const db = await getDb();

      const existingUser = await db
        .select()
        .from(users)
        .where(eq(users.email, user.email))
        .limit(1);

      if (existingUser.length === 0) {
        await db.insert(users).values({
          id: user.id,
          email: user.email,
          name: user.name || user.email.split("@")[0],
          role: "SELLER",
          isActive: true,
        });
      } else {
        await db
          .update(users)
          .set({
            name: user.name || existingUser[0].name,
          })
          .where(eq(users.email, user.email));
      }
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Auth sync error:", error);
    return NextResponse.json({ error: "Sync failed" }, { status: 500 });
  }
}
