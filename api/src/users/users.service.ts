import { Inject, Injectable } from "@nestjs/common";
import { eq } from "drizzle-orm";
import { DB, Database } from "../db/db.module";
import { users, User } from "../db/schema";

@Injectable()
export class UsersService {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findByEmail(email: string): Promise<User | undefined> {
    const [user] = await this.db.select().from(users).where(eq(users.email, email));
    return user;
  }

  async findById(id: string): Promise<User | undefined> {
    const [user] = await this.db.select().from(users).where(eq(users.id, id));
    return user;
  }

  async create(params: {
    email: string;
    passwordHash: string;
    firstName?: string;
    lastName?: string;
    phone?: string;
    role?: "passenger" | "admin";
  }): Promise<User> {
    const [user] = await this.db
      .insert(users)
      .values({
        email: params.email,
        passwordHash: params.passwordHash,
        firstName: params.firstName,
        lastName: params.lastName,
        phone: params.phone,
        role: params.role ?? "passenger",
      })
      .returning();
    return user;
  }
}
