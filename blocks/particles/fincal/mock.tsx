import { Car, GraduationCap, House, Palmtree, Plane, ShoppingBasket, Utensils } from "lucide-react";
import type { Account, Budget, Envelope, Goal, Holding, Loan, Person, Suggestion, Transaction } from "./types";

export const people: Person[] = [{ id: "arjun", name: "Arjun Mehta", short: "Arjun" }, { id: "meera", name: "Meera Mehta", short: "Meera" }];

export const accounts: Account[] = [
  { id: "hdfc", name: "Everyday account", institution: "HDFC Bank", kind: "bank", owner: "arjun", balance: 184520.42, number: "•••• 4821", reconciled: true },
  { id: "icici", name: "Joint savings", institution: "ICICI Bank", kind: "bank", owner: "meera", balance: 326840, number: "•••• 7190", changed: true },
  { id: "amex", name: "Platinum card", institution: "American Express", kind: "card", owner: "arjun", balance: -28760.55, number: "•••• 1008", limit: 250000, due: "18 Dec" },
  { id: "cash", name: "Cash", institution: "Wallet at home", kind: "cash", owner: "meera", balance: 8450, number: "Cash" },
  { id: "paytm", name: "Paytm wallet", institution: "Paytm", kind: "wallet", owner: "arjun", balance: 2320.75, number: "•••• 2204" },
];

export const transactions: Transaction[] = [
  { id: "t1", date: "Today", time: "10:42", payee: "BigBasket", category: "Groceries", account: "Platinum card", owner: "arjun", kind: "expense", amount: 3284.50, note: "Weekly vegetables and pantry", tags: ["home"], attachment: "receipt-dec-15.jpg" },
  { id: "t2", date: "Today", time: "09:15", payee: "Salary · Northstar Studio", category: "Salary", account: "Everyday account", owner: "arjun", kind: "income", amount: 185000 },
  { id: "t3", date: "Yesterday", time: "20:18", payee: "Café Madras", category: "Dining", account: "Paytm wallet", owner: "meera", kind: "expense", amount: 1280, tags: ["weekend"] },
  { id: "t4", date: "Yesterday", time: "12:02", payee: "Uber", category: "Transport", account: "Platinum card", owner: "arjun", kind: "expense", amount: 468.75 },
  { id: "t5", date: "13 Dec", time: "17:30", payee: "Nilaya Properties", category: "Rent", account: "Joint savings", owner: "meera", kind: "expense", amount: 48000, note: "December rent", tags: ["home"] },
  { id: "t6", date: "13 Dec", time: "11:45", payee: "To joint savings", category: "Transfer", account: "Everyday account", owner: "arjun", kind: "transfer", amount: 25000 },
  { id: "t7", date: "12 Dec", time: "16:20", payee: "Westside", category: "Shopping", account: "Platinum card", owner: "meera", kind: "expense", amount: 6499, attachment: "westside-bill.pdf" },
  { id: "t8", date: "12 Dec", time: "08:00", payee: "Tata Power", category: "Utilities", account: "Everyday account", owner: "arjun", kind: "expense", amount: 2842.20 },
  { id: "t9", date: "11 Dec", time: "19:08", payee: "BookMyShow", category: "Entertainment", account: "Paytm wallet", owner: "meera", kind: "expense", amount: 980 },
  { id: "t10", date: "10 Dec", time: "07:30", payee: "Green Leaf Organics", category: "Groceries", account: "Everyday account", owner: "meera", kind: "expense", amount: 2150 },
];

export const novemberTransactions: Transaction[] = [
  { id: "n1", date: "30 Nov", time: "18:20", payee: "Reliance Digital", category: "Shopping", account: "Platinum card", owner: "arjun", kind: "expense", amount: 8999, note: "Replacement headphones" },
  { id: "n2", date: "28 Nov", time: "09:00", payee: "Salary · Northstar Studio", category: "Salary", account: "Everyday account", owner: "arjun", kind: "income", amount: 185000 },
  { id: "n3", date: "25 Nov", time: "07:30", payee: "Axis Bluechip Fund SIP", category: "Investments", account: "Everyday account", owner: "arjun", kind: "expense", amount: 15000 },
  { id: "n4", date: "22 Nov", time: "20:05", payee: "Café Madras", category: "Dining", account: "Paytm wallet", owner: "meera", kind: "expense", amount: 1640 },
  { id: "n5", date: "15 Nov", time: "10:00", payee: "Nilaya Properties", category: "Rent", account: "Joint savings", owner: "meera", kind: "expense", amount: 48000 },
  { id: "n6", date: "12 Nov", time: "16:45", payee: "BigBasket", category: "Groceries", account: "Everyday account", owner: "meera", kind: "expense", amount: 4280 },
  { id: "n7", date: "08 Nov", time: "11:30", payee: "Tata Power", category: "Utilities", account: "Everyday account", owner: "arjun", kind: "expense", amount: 2650.40 },
];

export const octoberTransactions: Transaction[] = [
  { id: "o1", date: "31 Oct", time: "19:10", payee: "Green Leaf Organics", category: "Groceries", account: "Everyday account", owner: "meera", kind: "expense", amount: 3120 },
  { id: "o2", date: "28 Oct", time: "09:00", payee: "Salary · Northstar Studio", category: "Salary", account: "Everyday account", owner: "arjun", kind: "income", amount: 185000 },
  { id: "o3", date: "20 Oct", time: "07:00", payee: "Home loan EMI", category: "Loan", account: "Everyday account", owner: "arjun", kind: "expense", amount: 42918 },
  { id: "o4", date: "15 Oct", time: "10:00", payee: "Nilaya Properties", category: "Rent", account: "Joint savings", owner: "meera", kind: "expense", amount: 48000 },
];

export const budgets: Budget[] = [
  { id: "groceries", name: "Groceries", owner: "all", limit: 30000, spent: 18540, icon: <ShoppingBasket />, note: "₹11,460 left · 16 days to go" },
  { id: "dining", name: "Dining out", owner: "all", limit: 12000, spent: 9720, icon: <Utensils />, note: "₹2,280 left · 81% used" },
  { id: "transport", name: "Transport", owner: "all", limit: 10000, spent: 6240, icon: <Car />, note: "₹3,760 left · on track" },
];

export const envelopes: Envelope[] = [
  { id: "holiday", name: "Japan holiday", owner: "all", balance: 86400, monthly: 20000, icon: <Plane />, note: "Next top-up on 1 Jan" },
  { id: "home", name: "Home repairs", owner: "all", balance: 42300, monthly: 10000, icon: <House />, note: "For repairs and replacements" },
  { id: "learning", name: "Learning", owner: "arjun", balance: 15800, monthly: 5000, icon: <GraduationCap />, note: "Courses, books and conferences" },
];

export const goals: Goal[] = [
  { id: "car", name: "Electric car", owner: "all", saved: 485000, target: 1200000, monthly: 45000, date: "Mar 2028", icon: <Car /> },
  { id: "education", name: "Aarav’s education", owner: "all", saved: 1250000, target: 4000000, monthly: 60000, date: "Jun 2032", icon: <GraduationCap /> },
  { id: "sabbatical", name: "Meera’s sabbatical", owner: "meera", saved: 320000, target: 600000, monthly: 20000, date: "Sep 2027", icon: <Palmtree /> },
];

export const holdings: Holding[] = [
  { id: "nifty", name: "Nippon India Nifty 50 BeES", symbol: "NIFTYBEES", kind: "Shares", owner: "arjun", units: 820, price: 282.44, value: 231600.80, cost: 184500, change: 25.58, updated: "NSE · 15 Dec close" },
  { id: "reliance", name: "Reliance Industries", symbol: "RELIANCE", kind: "Shares", owner: "meera", units: 65, price: 1482.60, value: 96369, cost: 78200, change: 23.23, updated: "NSE · 15 Dec close" },
  { id: "axis", name: "Axis Bluechip Fund · Direct Growth", symbol: "120465", kind: "Mutual fund", owner: "arjun", units: 4850.224, price: 62.18, value: 301586.93, cost: 242000, change: 24.62, updated: "AMFI · 15 Dec NAV" },
  { id: "ppf", name: "Public Provident Fund", symbol: "PPF", kind: "Deposit", owner: "meera", units: 1, price: 682400, value: 682400, cost: 600000, change: 13.73, updated: "Updated 30 Nov" },
];

export const loans: Loan[] = [
  { id: "home", name: "Home loan", lender: "HDFC Bank", owner: "arjun", balance: 3842000, principal: 5000000, rate: 8.35, emi: 42918, paid: 1158000, end: "Aug 2036" },
  { id: "car", name: "Car loan", lender: "ICICI Bank", owner: "meera", balance: 286400, principal: 600000, rate: 9.10, emi: 12458, paid: 313600, end: "Feb 2028" },
];

export const suggestions: Suggestion[] = [
  { id: "rent", title: "Nilaya Properties", detail: "Monthly rent · due today", amount: 48000, category: "Rent", account: "Joint savings", kind: "repeating", date: "15 Dec" },
  { id: "sip", title: "Axis Bluechip Fund SIP", detail: "Repeating investment · due today", amount: 15000, category: "Investments", account: "Everyday account", kind: "repeating", date: "15 Dec" },
  { id: "internet", title: "Jio Fiber", detail: "Monthly broadband · due tomorrow", amount: 1199, category: "Utilities", account: "Everyday account", kind: "repeating", date: "16 Dec" },
  { id: "transfer", title: "From Meera", detail: "Shared grocery expenses · accept to add", amount: 3500, category: "Transfer", account: "Everyday account", kind: "transfer", date: "14 Dec" },
];

export const upcoming = [
  { day: "16", month: "DEC", title: "Jio Fiber", note: "Broadband · Everyday account", amount: 1199 },
  { day: "18", month: "DEC", title: "Platinum card payment", note: "Minimum due ₹1,440", amount: 28760.55 },
  { day: "20", month: "DEC", title: "Home loan EMI", note: "HDFC Bank · auto-debit", amount: 42918 },
  { day: "25", month: "DEC", title: "Axis Bluechip SIP", note: "Direct Growth · monthly", amount: 15000 },
];

export const monthlySpending = [
  { label: "Jul", value: 112400 }, { label: "Aug", value: 128900 }, { label: "Sep", value: 104800 },
  { label: "Oct", value: 139200 }, { label: "Nov", value: 118600 }, { label: "Dec", value: 86420 },
];

export const netWorth = [
  { label: "Jun", value: 7820000 }, { label: "Jul", value: 8040000 }, { label: "Aug", value: 8210000 },
  { label: "Sep", value: 8530000 }, { label: "Oct", value: 8740000 }, { label: "Nov", value: 9020000 },
  { label: "Dec", value: 9286567 },
];

export const categories = [
  { name: "Groceries", payees: 18, monthly: 18540, owner: "Household" },
  { name: "Dining", payees: 24, monthly: 9720, owner: "Household" },
  { name: "Transport", payees: 12, monthly: 6240, owner: "Household" },
  { name: "Utilities", payees: 8, monthly: 8540, owner: "Household" },
  { name: "Shopping", payees: 16, monthly: 12840, owner: "Household" },
  { name: "Rent", payees: 1, monthly: 48000, owner: "Household" },
];

export const repeating = [
  { name: "Home rent", detail: "Monthly on the 15th · Joint savings", amount: 48000, next: "15 Jan 2027" },
  { name: "Axis Bluechip SIP", detail: "Monthly on the 25th · Everyday account", amount: 15000, next: "25 Dec 2026" },
  { name: "Jio Fiber", detail: "Monthly on the 16th · Everyday account", amount: 1199, next: "16 Dec 2026" },
  { name: "Home loan EMI", detail: "Monthly on the 20th · Everyday account", amount: 42918, next: "20 Dec 2026" },
];
