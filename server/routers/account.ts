import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure, router } from "../trpc";
import { db } from "@/lib/db";
import { accounts, transactions } from "@/lib/db/schema";
import { eq, and, desc } from "drizzle-orm";
import { isValidCardNumber } from "@/lib/validation";
import { randomInt } from "crypto";

function generateAccountNumber(): string {
  return randomInt(0, 10000000000)
    .toString()
    .padStart(10, "0");
}

export const accountRouter = router({
  createAccount: protectedProcedure
    .input(
      z.object({
        accountType: z.enum(["checking", "savings"]),
      })
    )
    .mutation(async ({ input, ctx }) => {
      // Check if user already has an account of this type
      const existingAccount = await db
        .select()
        .from(accounts)
        .where(and(eq(accounts.userId, ctx.user.id), eq(accounts.accountType, input.accountType)))
        .get();

      if (existingAccount) {
        throw new TRPCError({
          code: "CONFLICT",
          message: `You already have a ${input.accountType} account`,
        });
      }

      let accountNumber;
      let isUnique = false;

      // Generate unique account number
      while (!isUnique) {
        accountNumber = generateAccountNumber();
        const existing = await db.select().from(accounts).where(eq(accounts.accountNumber, accountNumber)).get();
        isUnique = !existing;
      }

      await db.insert(accounts).values({
        userId: ctx.user.id,
        accountNumber: accountNumber!,
        accountType: input.accountType,
        balance: 0,
        status: "active",
      });

      // Fetch the created account
      const account = await db.select().from(accounts).where(eq(accounts.accountNumber, accountNumber!)).get();

      if (!account) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Account was created but could not be retrieved. Please refresh and try again.",
        });
      }

      return account;
    }),

  getAccounts: protectedProcedure.query(async ({ ctx }) => {
    const userAccounts = await db.select().from(accounts).where(eq(accounts.userId, ctx.user.id));

    return userAccounts;
  }),

  fundAccount: protectedProcedure
    .input(
      z
        .object({
          accountId: z.number(),
          amount: z.number().positive(),
          fundingSource: z.object({
            type: z.enum(["card", "bank"]),
            accountNumber: z.string(),
            routingNumber: z.string().optional(),
          }),
        })
        .superRefine((data, ctx) => {
          if (data.fundingSource.type === "bank") {
            const routing = data.fundingSource.routingNumber;
            if (!routing || !/^\d{9}$/.test(routing)) {
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: "Routing number is required for bank transfers and must be 9 digits",
                path: ["fundingSource", "routingNumber"],
              });
            }
          }
        })
    )
    .mutation(async ({ input, ctx }) => {
      // input.amount is already a validated number from Zod (z.number().positive())
      const amount = input.amount;

      // Validate card number when funding via card
      if (input.fundingSource.type === "card" && !isValidCardNumber(input.fundingSource.accountNumber)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Invalid card number",
        });
      }

      // Verify account belongs to user
      const account = await db
        .select()
        .from(accounts)
        .where(and(eq(accounts.id, input.accountId), eq(accounts.userId, ctx.user.id)))
        .get();

      if (!account) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Account not found",
        });
      }

      if (account.status !== "active") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Account is not active",
        });
      }

      const newBalance = account.balance + amount;

      // better-sqlite3 transactions are synchronous — no await needed or valid here.
      // Wrapping insert → fetch → balance update atomically prevents a partial
      // failure from leaving a recorded deposit with no matching balance update.
      // Named depositRecord to avoid shadowing the `transactions` schema import.
      const depositRecord = db.transaction((tx) => {
        tx.insert(transactions).values({
          accountId: input.accountId,
          type: "deposit",
          amount,
          description: `Funding from ${input.fundingSource.type}`,
          status: "completed",
          processedAt: new Date().toISOString(),
        }).run();

        const created = tx
          .select()
          .from(transactions)
          .where(eq(transactions.accountId, input.accountId))
          .orderBy(desc(transactions.createdAt))
          .limit(1)
          .get();

        tx.update(accounts)
          .set({ balance: newBalance })
          .where(eq(accounts.id, input.accountId))
          .run();

        return created;
      });

      return {
        transaction: depositRecord,
        newBalance,
      };
    }),

  getTransactions: protectedProcedure
    .input(
      z.object({
        accountId: z.number(),
      })
    )
    .query(async ({ input, ctx }) => {
      // Verify account belongs to user
      const account = await db
        .select()
        .from(accounts)
        .where(and(eq(accounts.id, input.accountId), eq(accounts.userId, ctx.user.id)))
        .get();

      if (!account) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Account not found",
        });
      }

      const accountTransactions = await db
        .select()
        .from(transactions)
        .where(eq(transactions.accountId, input.accountId))
        .orderBy(desc(transactions.createdAt));

      return accountTransactions.map((transaction) => ({
        ...transaction,
        accountType: account.accountType,
      }));
    }),
});
