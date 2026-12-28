import { ObjectId } from "mongodb";
import { getCredentialAccount } from "@/lib/auth/auth-credentials";
import { connectDB, mongoose } from "@/lib/db";

/**
 * Whether the account has a password of its own. One that has only ever signed
 * in with Google, Apple or an emailed code has none: the change-password form
 * then asks for no old password. Reads the same two places as
 * `changeOwnPassword` (lib/auth/own-password.ts), which decides in the end.
 */
export async function hasOwnPassword(userId: string): Promise<boolean> {
  await connectDB();
  const db = mongoose.connection.db;
  if (!db) throw new Error("Database not connected");
  const id = new ObjectId(userId);
  if ((await getCredentialAccount(db, id))?.password) return true;
  const user = await db.collection<{ password?: string }>("user").findOne({ _id: id }, { projection: { password: 1 } });
  return Boolean(user?.password);
}
