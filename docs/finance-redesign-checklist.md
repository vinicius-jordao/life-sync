# Finance Redesign Checklist

Last update: 2026-03-11
Source file: `src/components/addons/Finances/index.tsx`

## Goal
- [ ] Make finances easy to understand on first use.
- [ ] Ensure each type of information has one clear home.
- [ ] Reduce giant lists and repeated sections.
- [ ] Keep common finance actions obvious: add income, add expense, pay bill, transfer, attach receipt.

## Phase 1: Navigation cleanup
- [x] Replace old tabs with `Transactions`, `Recurring`, `Planning`, `Settings`.
- [x] Merge old `Timeline` + `Transactions` into the same navigation tab.
- [x] Rename `Bills` to `Recurring`.
- [x] Rename `Setup` to `Settings`.
- [x] Remove the `Home` tab after validating that it only duplicated other workflows.

## Phase 2: History control
- [x] Add default history window to operational records.
- [x] Default history window to `Last 90 days`.
- [x] Apply the history window to confirmed income.
- [x] Apply the history window to expense history.
- [x] Apply the history window to receipt history.
- [ ] Replace window-only filtering with real pagination or cursor loading.

## Phase 3: Separate rules from history
- [x] Move expected income schedules out of `Transactions`.
- [x] Move transfer schedules out of `Transactions`.
- [x] Move any remaining rule-only blocks out of transaction-heavy areas.
- [x] Move the full projected cash flow view from `Transactions` to `Planning`.
- [x] Review the `Activity` timeline and keep it as planning context instead of transaction history.

## Phase 4: Clarify each tab
- [x] `Transactions`: posted history and operational records only.
- [x] `Recurring`: bills, income schedules, transfer schedules, reserves.
- [x] `Planning`: future simulation only, without repeating history tables.
- [x] `Settings`: configuration only.

## Phase 5: Accounts and data model
- [x] Create a dedicated `Accounts` tab.
- [x] Show running balance per account.
- [x] Add reconciliation flow.
- [x] Separate `real transaction`, `recurring rule`, and `projected event` more clearly in the data model.

## UX follow-up
- [ ] Review labels and keep one language only across the module.
- [ ] Simplify forms to match common finance apps.
- [ ] Audit empty states and helper text after the tab cleanup.
- [ ] Break `FinancesAddon.tsx` into smaller subcomponents.
