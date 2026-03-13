import { z } from "zod";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { createHmac } from "crypto";
import { TRPCError } from "@trpc/server";
import { publicProcedure, router } from "../trpc";
import { db } from "@/lib/db";
import { users, sessions } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { isValidEmailTld, isValidStateCode } from "@/lib/validation";

// SEC-301: HMAC-SHA256 is the correct primitive for SSN storage.
// Unlike bcrypt, HMAC with a server-side secret makes precomputation
// attacks infeasible even against the small 10^9 SSN search space,
// because an attacker who steals the DB but not the secret cannot
// compute anything useful. It is also deterministic, enabling future
// KYC verification without storing the plaintext.
const SSN_HMAC_SECRET = process.env.SSN_HMAC_SECRET || "temporary-ssn-secret-for-interview";
if (!process.env.SSN_HMAC_SECRET) {
  console.warn("[security] SSN_HMAC_SECRET is not set — using insecure fallback. Set this env var before deploying.");
}

// A predictable JWT secret enables full session forgery — warn on the same pattern.
const JWT_SECRET = process.env.JWT_SECRET || "temporary-secret-for-interview";
if (!process.env.JWT_SECRET) {
  console.warn("[security] JWT_SECRET is not set — using insecure fallback. Set this env var before deploying.");
}

function hashSsn(ssn: string): string {
  return createHmac("sha256", SSN_HMAC_SECRET).update(ssn).digest("hex");
}

// Append "; Secure" in production so the session cookie is only sent over HTTPS.
// Omitting this in development allows the app to run on http://localhost without issues.
const SECURE_COOKIE_FLAG = process.env.NODE_ENV === "production" ? "; Secure" : "";

export const authRouter = router({
  signup: publicProcedure
    .input(
      z.object({
        email: z
          .string()
          .email("Invalid email address")
          .toLowerCase()
          .refine(isValidEmailTld, "Invalid email domain (check for typos like .con instead of .com)"),
        password: z
          .string()
          .min(8)
          .refine(
            (p) => /[A-Z]/.test(p) && /[a-z]/.test(p) && /\d/.test(p) && /[^A-Za-z0-9]/.test(p),
            "Password must include uppercase, lowercase, number, and special character"
          ),
        firstName: z.string().min(1),
        lastName: z.string().min(1),
        phoneNumber: z.string().regex(/^\+?\d{10,15}$/),
        dateOfBirth: z.string().refine((d) => {
          const birth = new Date(d);
          const today = new Date();
          if (isNaN(birth.getTime()) || birth >= today) return false;
          const age = (today.getTime() - birth.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
          return age >= 18;
        }, "Must be 18 or older with a valid date of birth in the past"),
        ssn: z.string().regex(/^\d{9}$/),
        address: z.string().min(1),
        city: z.string().min(1),
        state: z
          .string()
          .length(2)
          .toUpperCase()
          .refine(isValidStateCode, "Invalid state code. Use a valid 2-letter US state abbreviation."),
        zipCode: z.string().regex(/^\d{5}$/),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const existingUser = await db.select().from(users).where(eq(users.email, input.email)).get();

      if (existingUser) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "User already exists",
        });
      }

      const hashedPassword = await bcrypt.hash(input.password, 10);
      const hashedSsn = hashSsn(input.ssn);

      await db.insert(users).values({
        ...input,
        password: hashedPassword,
        ssn: hashedSsn,
      });

      // Fetch the created user
      const user = await db.select().from(users).where(eq(users.email, input.email)).get();

      if (!user) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to create user",
        });
      }

      // Create session
      const token = jwt.sign({ userId: user.id }, JWT_SECRET, { expiresIn: "7d" });

      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 7);

      await db.delete(sessions).where(eq(sessions.userId, user.id));
      await db.insert(sessions).values({
        userId: user.id,
        token,
        expiresAt: expiresAt.toISOString(),
      });

      // Set cookie
      if ("setHeader" in ctx.res) {
        ctx.res.setHeader("Set-Cookie", `session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=604800${SECURE_COOKIE_FLAG}`);
      } else {
        (ctx.res as Headers).set("Set-Cookie", `session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=604800${SECURE_COOKIE_FLAG}`);
      }

      // Token is already set as an HttpOnly cookie — returning it in the body
      // would make it JS-accessible and partially defeat HttpOnly's purpose.
      return { user: { ...user, password: undefined, ssn: undefined }, expiresAt: expiresAt.toISOString() };
    }),

  login: publicProcedure
    .input(
      z.object({
        email: z.string().email(),
        password: z.string(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const user = await db.select().from(users).where(eq(users.email, input.email)).get();

      if (!user) {
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message: "Invalid credentials",
        });
      }

      const validPassword = await bcrypt.compare(input.password, user.password);

      if (!validPassword) {
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message: "Invalid credentials",
        });
      }

      const token = jwt.sign({ userId: user.id }, JWT_SECRET, { expiresIn: "7d" });

      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 7);

      await db.delete(sessions).where(eq(sessions.userId, user.id));
      await db.insert(sessions).values({
        userId: user.id,
        token,
        expiresAt: expiresAt.toISOString(),
      });

      if ("setHeader" in ctx.res) {
        ctx.res.setHeader("Set-Cookie", `session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=604800${SECURE_COOKIE_FLAG}`);
      } else {
        (ctx.res as Headers).set("Set-Cookie", `session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=604800${SECURE_COOKIE_FLAG}`);
      }

      return { user: { ...user, password: undefined, ssn: undefined }, expiresAt: expiresAt.toISOString() };
    }),

  logout: publicProcedure.mutation(async ({ ctx }) => {
    if (ctx.user) {
      // Delete session from database
      let token: string | undefined;
      if ("cookies" in ctx.req) {
        token = (ctx.req as any).cookies.session;
      } else {
        const cookieHeader = ctx.req.headers.get?.("cookie") || (ctx.req.headers as any).cookie;
        token = cookieHeader
          ?.split("; ")
          .find((c: string) => c.startsWith("session="))
          ?.split("=")[1];
      }
      if (token) {
        await db.delete(sessions).where(eq(sessions.token, token));
      }
    }

    if ("setHeader" in ctx.res) {
      ctx.res.setHeader("Set-Cookie", `session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${SECURE_COOKIE_FLAG}`);
    } else {
      (ctx.res as Headers).set("Set-Cookie", `session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${SECURE_COOKIE_FLAG}`);
    }

    return {
      success: !!ctx.user,
      message: ctx.user ? "Logged out successfully" : "No active session to log out",
    };
  }),
});
