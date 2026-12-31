import { z } from 'zod'

export const SCHEMA_VERSION = 1 as const

/**
 * Objects keep fields they don't know (added by a newer app version), so an older cached copy of the app can't drop them when
 * it saves. Typed as ordinary objects so `Omit`, spreads and excess-property checks keep working.
 */
export const object = z.looseObject as unknown as typeof z.object

export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
export const yearMonth = z.string().regex(/^\d{4}-\d{2}$/, 'Expected YYYY-MM')
export const cents = z.number().int()
const id = z.string().min(1)

export const FREQUENCIES = [
  'once',
  'weekly',
  'fortnightly',
  'four-weekly',
  'monthly',
  'quarterly',
  'half-yearly',
  'annually',
] as const
export const frequencySchema = z.enum(FREQUENCIES)

export const scheduleSchema = object({
  frequency: frequencySchema,
  startDate: isoDate,
  endDate: isoDate.optional(),
})

export const splitRuleSchema = z.discriminatedUnion('method', [
  object({ method: z.literal('household-default') }),
  object({ method: z.literal('equal') }),
  object({ method: z.literal('weights'), weights: z.record(z.string(), z.number().nonnegative()) }),
  object({ method: z.literal('fixed'), amounts: z.record(z.string(), cents) }),
  object({ method: z.literal('income-ratio') }),
])

export const ownershipSchema = z.discriminatedUnion('type', [
  object({ type: z.literal('personal'), personId: id }),
  object({ type: z.literal('joint'), split: splitRuleSchema }),
])

const accountOwnershipSchema = z.discriminatedUnion('type', [
  object({ type: z.literal('personal'), personId: id }),
  object({ type: z.literal('joint') }),
])

const overridesSchema = z.record(z.string(), cents)

/** Per-occurrence change to a series, keyed by the occurrence's original scheduled date (Outlook-style). */
export const occurrenceExceptionSchema = object({
  skip: z.boolean().optional(),
  amount: cents.nonnegative().optional(),
  date: isoDate.optional(),
  paidBy: z.string().optional(),
  note: z.string().optional(),
  /** This occurrence only: a different category, account (transfers: from-account) or owner. */
  categoryId: z.string().optional(),
  accountId: z.string().optional(),
  ownership: ownershipSchema.optional(),
})
const exceptionsSchema = z.record(z.string(), occurrenceExceptionSchema)

/** `paidBy` value meaning "paid from joint money" – creates no who-owes-whom balance. */
export const JOINT_PAYER = 'joint'

const audit = {
  createdAt: z.string(),
  createdBy: z.string(),
  updatedAt: z.string(),
  updatedBy: z.string(),
}

// ---------- Household ----------

export const personSchema = object({
  id,
  name: z.string().min(1),
  colour: z.string(),
  slotId: z.string().optional(),
})

export const ACCOUNT_KINDS = ['everyday', 'savings', 'credit', 'offset', 'investment', 'managed-fund', 'shares', 'cash'] as const
export const accountSchema = object({
  id,
  name: z.string().min(1),
  institution: z.string().optional(),
  kind: z.enum(ACCOUNT_KINDS),
  ownership: accountOwnershipSchema,
  /** Last known balance (manual snapshot from your banking app). */
  balance: cents.optional(),
  balanceAsOf: isoDate.optional(),
  archived: z.boolean().default(false),
})

export const categorySchema = object({
  id,
  name: z.string().min(1),
  group: z.string().min(1),
  kind: z.enum(['expense', 'income']),
  colour: z.string(),
  /** Optional emoji shown on chips. */
  icon: z.string().optional(),
  archived: z.boolean().default(false),
})

export const BUCKET_KINDS = ['savings', 'investment', 'spending'] as const
export const bucketSchema = object({
  id,
  name: z.string().min(1),
  kind: z.enum(BUCKET_KINDS),
  ownership: ownershipSchema,
  target: cents.optional(),
  targetDate: isoDate.optional(),
  openingBalance: cents.default(0),
  colour: z.string(),
  /** Account the goal's money is held in (e.g. a mortgage offset account). */
  accountId: z.string().optional(),
  archived: z.boolean().default(false),
})

export const LOAN_FREQUENCIES = ['weekly', 'fortnightly', 'monthly'] as const
export const loanSchema = object({
  id,
  name: z.string().min(1),
  lender: z.string().optional(),
  ownership: accountOwnershipSchema,
  /** Outstanding principal as at `balanceAsOf`. */
  balance: cents.nonnegative(),
  balanceAsOf: isoDate,
  annualRatePct: z.number().min(0).max(30),
  repaymentType: z.enum(['principal-and-interest', 'interest-only']),
  repayment: cents.nonnegative(),
  repaymentFrequency: z.enum(LOAN_FREQUENCIES),
  /** Scheduled end of the loan term (used for "keep the term, pay less"). */
  termEndDate: isoDate.optional(),
  propertyValue: cents.optional(),
  /** Accounts whose balances offset this loan's interest. */
  offsetAccountIds: z.array(z.string()).default([]),
  /** Regular-expense series in the plan that represents the repayments. */
  repaymentSeriesId: z.string().optional(),
  /** Any past or upcoming repayment date – anchors the repayment schedule (defaults to balanceAsOf). */
  repaymentStartDate: isoDate.optional(),
  /** Account repayments come out of, and who pays (person id or JOINT_PAYER). */
  accountId: z.string().optional(),
  paidBy: z.string().optional(),
  categoryId: z.string().optional(),
  /** Count repayments as expenses automatically when no plan series is linked (default true). */
  countRepayments: z.boolean().default(true),
  /** Repayments count as expenses from this date (e.g. settlement date); defaults to the start of each FY. */
  countRepaymentsFrom: isoDate.optional(),
  /** Day of month the bank debits interest (if different to repayment days). */
  interestChargeDay: z.number().int().min(1).max(31).optional(),
  archived: z.boolean().default(false),
})

export const settingsSchema = object({
  name: z.string().min(1),
  currency: z.string().default('AUD'),
  locale: z.string().default('en-AU'),
  fyStartMonth: z.number().int().min(1).max(12).default(7),
  defaultSplit: splitRuleSchema,
  housingTargetPct: z.number().min(0).max(100).default(30),
  autoLockMinutes: z.number().int().min(1).max(240).default(15),
  /** Track split % and who-owes-whom. Off = pooled money: shared costs are just "Shared". */
  trackSplits: z.boolean().default(true),
})

export const householdDocSchema = object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  settings: settingsSchema,
  people: z.array(personSchema),
  accounts: z.array(accountSchema),
  categories: z.array(categorySchema),
  buckets: z.array(bucketSchema),
  loans: z.array(loanSchema).default([]),
})

// ---------- Plan (per financial year) ----------

export const incomeSourceSchema = object({
  id,
  personId: id,
  name: z.string().min(1),
  netAmount: cents.nonnegative(),
  schedule: scheduleSchema,
  accountId: z.string().optional(),
  categoryId: z.string().optional(),
  gross: z
    .object({
      annualPackage: cents,
      superRatePct: z.number(),
      includesSuper: z.boolean(),
    })
    .optional(),
  overrides: overridesSchema.optional(),
  exceptions: exceptionsSchema.optional(),
  notes: z.string().optional(),
  /** Amount is an estimate (e.g. electricity) – actuals are confirmed per occurrence. */
  estimate: z.boolean().optional(),
  copiedFrom: z.string().optional(),
  ...audit,
})

export const recurringItemSchema = object({
  id,
  name: z.string().min(1),
  categoryId: id,
  amount: cents.nonnegative(),
  schedule: scheduleSchema,
  ownership: ownershipSchema,
  /** Who normally pays: a person id or JOINT_PAYER. Defaults to the owner (personal) or joint money (joint). */
  paidBy: z.string().optional(),
  accountId: z.string().optional(),
  overrides: overridesSchema.optional(),
  exceptions: exceptionsSchema.optional(),
  notes: z.string().optional(),
  /** Amount is an estimate (e.g. electricity) – actuals are confirmed per occurrence. */
  estimate: z.boolean().optional(),
  copiedFrom: z.string().optional(),
  /** These are the repayments of this loan (household `loans[].id`). */
  loanId: z.string().optional(),
  ...audit,
})

export const allocationSchema = object({
  id,
  bucketId: id,
  /** Account the money is transferred from (destination = the goal's account). */
  accountId: z.string().optional(),
  amount: cents.nonnegative(),
  schedule: scheduleSchema,
  ownership: ownershipSchema,
  paidBy: z.string().optional(),
  overrides: overridesSchema.optional(),
  exceptions: exceptionsSchema.optional(),
  notes: z.string().optional(),
  /** Amount is an estimate (e.g. electricity) – actuals are confirmed per occurrence. */
  estimate: z.boolean().optional(),
  copiedFrom: z.string().optional(),
  ...audit,
})

/** Scheduled transfer between two accounts (not income or spending – just moving money). */
export const transferSeriesSchema = object({
  id,
  name: z.string().min(1),
  amount: cents.nonnegative(),
  schedule: scheduleSchema,
  fromAccountId: id,
  toAccountId: id,
  paidBy: z.string().optional(),
  overrides: overridesSchema.optional(),
  exceptions: exceptionsSchema.optional(),
  notes: z.string().optional(),
  /** Amount is an estimate (e.g. electricity) – actuals are confirmed per occurrence. */
  estimate: z.boolean().optional(),
  copiedFrom: z.string().optional(),
  ...audit,
})

export const planDocSchema = object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  fy: z.number().int(),
  incomes: z.array(incomeSourceSchema),
  recurring: z.array(recurringItemSchema),
  allocations: z.array(allocationSchema),
  transfers: z.array(transferSeriesSchema).default([]),
  /** Monthly spending limit per category id. */
  categoryBudgets: z.record(z.string(), cents.nonnegative()).default({}),
})

// ---------- Ledger (per calendar month) ----------

export const TRANSACTION_TYPES = ['expense', 'income', 'savings', 'transfer'] as const
export const transactionSchema = object({
  id,
  date: isoDate,
  type: z.enum(TRANSACTION_TYPES),
  amount: cents.positive(),
  description: z.string(),
  categoryId: z.string().optional(),
  bucketId: z.string().optional(),
  accountId: z.string().optional(),
  paidBy: id,
  ownership: ownershipSchema,
  recurringId: z.string().optional(),
  /** Destination account for savings and transfers (accountId = source). */
  toAccountId: z.string().optional(),
  tags: z.array(z.string()).optional(),
  notes: z.string().optional(),
  ...audit,
})

export const settlementSchema = object({
  id,
  date: isoDate,
  from: id,
  to: id,
  amount: cents.positive(),
  note: z.string().optional(),
  ...audit,
})

export const ledgerDocSchema = object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  month: yearMonth,
  transactions: z.array(transactionSchema),
  settlements: z.array(settlementSchema),
})

export type Cents = number
export type ISODate = string
export type YearMonth = string
export type Frequency = z.infer<typeof frequencySchema>
export type Schedule = z.infer<typeof scheduleSchema>
export type SplitRule = z.infer<typeof splitRuleSchema>
export type Ownership = z.infer<typeof ownershipSchema>
export type Person = z.infer<typeof personSchema>
export type Account = z.infer<typeof accountSchema>
export type Category = z.infer<typeof categorySchema>
export type Bucket = z.infer<typeof bucketSchema>
export type Loan = z.infer<typeof loanSchema>
export type LoanFrequency = (typeof LOAN_FREQUENCIES)[number]
export type Settings = z.infer<typeof settingsSchema>
export type HouseholdDoc = z.infer<typeof householdDocSchema>
export type IncomeSource = z.infer<typeof incomeSourceSchema>
export type RecurringItem = z.infer<typeof recurringItemSchema>
export type Allocation = z.infer<typeof allocationSchema>
export type TransferSeries = z.infer<typeof transferSeriesSchema>
export type OccurrenceException = z.infer<typeof occurrenceExceptionSchema>
export type PlanDoc = z.infer<typeof planDocSchema>
export type TransactionType = (typeof TRANSACTION_TYPES)[number]
export type Transaction = z.infer<typeof transactionSchema>
export type Settlement = z.infer<typeof settlementSchema>
export type LedgerDoc = z.infer<typeof ledgerDocSchema>
export type Audit = Pick<Transaction, 'createdAt' | 'createdBy' | 'updatedAt' | 'updatedBy'>

/** Logical document paths on the data branch (without the `.enc.json` suffix). */
/** Month-end balances, recorded automatically once a month for net worth over time. */
export const snapshotSchema = object({
  recordedAt: z.string(),
  accounts: z.record(z.string(), cents),
  loans: z.record(z.string(), cents),
})
export const snapshotsDocSchema = object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  months: z.record(z.string(), snapshotSchema),
})
export type Snapshot = z.infer<typeof snapshotSchema>
export type SnapshotsDoc = z.infer<typeof snapshotsDocSchema>

export const docPath = {
  household: 'household',
  snapshots: 'snapshots',
  plan: (fy: number) => `plans/FY${fy}`,
  ledger: (month: YearMonth) => `ledger/${month}`,
}
