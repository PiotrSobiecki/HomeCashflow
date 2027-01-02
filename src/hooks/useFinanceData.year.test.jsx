import { renderHook, waitFor, act } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useFinanceData } from './useFinanceData';
import { fetchFinanceData, createTransaction, patchTransaction } from '../lib/api';

const auth = vi.hoisted(() => ({ user: { id: 'user' }, isGuest: false }));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('./usePolling', () => ({ usePolling: () => {} }));
vi.mock('../lib/api', async (importOriginal) => ({
  ...await importOriginal(), fetchFinanceData: vi.fn(), createTransaction: vi.fn(), patchTransaction: vi.fn(),
}));

const GUEST_KEY = 'homecashflow-guest-data';
const rent = { id: 'rent', name: 'Czynsz', amount: 1000, isFixed: true, date: '2026-12-10', updatedAt: 'u1' };
const gift = { id: 'gift', name: 'Prezenty', amount: 300, isFixed: false, category: 'Inne', date: '2026-12-20', updatedAt: 'u2' };
const byYear = {
  2026: { months: { 0: { incomes: [], expenses: [{ id: 'old', name: 'Narty', amount: 700, date: '2026-01-15' }] }, 11: { incomes: [], expenses: [rent, gift] } } },
  2027: { months: { 0: { incomes: [], expenses: [{ id: 'new', name: 'Zakupy', amount: 50, date: '2027-01-02' }] } } },
};

beforeEach(() => {
  vi.clearAllMocks();
  const store = new Map();
  vi.stubGlobal('localStorage', { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) });
  auth.isGuest = false;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2027, 0, 2, 12));
  fetchFinanceData.mockImplementation(async (year) => ({ data: byYear[year] ?? {} }));
  createTransaction.mockImplementation(async (t) => ({ ...t, id: `srv-${t.name}`, updatedAt: 'now' }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const render = async () => {
  const hook = renderHook(() => useFinanceData());
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  return hook;
};
const names = (result) => result.current.currentMonthData.expenses.map(e => e.name);

it('opens the current year and keeps last year out of it', async () => {
  const { result } = await render();
  expect(result.current.year).toBe(2027);
  expect(names(result)).toContain('Zakupy');
  expect(names(result)).not.toContain('Narty');
});

it('January inherits fixed items from last December, dated in the new year', async () => {
  const { result } = await render();
  await waitFor(() => expect(names(result)).toContain('Czynsz'));
  expect(createTransaction).toHaveBeenCalledTimes(1);
  expect(createTransaction).toHaveBeenCalledWith(expect.objectContaining({
    name: 'Czynsz', txnDate: '2027-01-10', year: 2027, month: 0, isFixed: true, inherited: true,
  }));
});

it('goes back from January to last December without rewriting its dates', async () => {
  const { result } = await render();
  await act(() => result.current.setSelectedMonth(-1));
  expect(result.current.year).toBe(2026);
  expect(result.current.selectedMonth).toBe(11);
  expect(names(result)).toEqual(['Czynsz', 'Prezenty']);
  expect(result.current.yearlySummary.expenses).toBe(2000);
  expect(patchTransaction).not.toHaveBeenCalled();

  await act(() => result.current.setSelectedMonth(12));
  expect(result.current.year).toBe(2027);
  expect(result.current.selectedMonth).toBe(0);
});

it('keeps an entry dated last year out of the year on screen', async () => {
  const { result } = await render();
  await act(async () => { result.current.addIncome('Premia', '900', false, '2026-12-31'); });
  expect(createTransaction).toHaveBeenCalledWith(expect.objectContaining({ name: 'Premia', year: 2026, month: 11 }));
  expect(result.current.yearlySummary.income).toBe(0);
});

it('copies no fixed items when the current year failed to load', async () => {
  const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
  fetchFinanceData.mockRejectedValueOnce(new Error('offline'));
  await render();
  await act(async () => {});
  expect(createTransaction).not.toHaveBeenCalled();
  errorLog.mockRestore();
});

it('splits guest data by year and keeps the 2026 blob', async () => {
  auth.isGuest = true;
  localStorage.setItem(GUEST_KEY, JSON.stringify(byYear[2026]));
  const { result } = await render();
  await waitFor(() => expect(names(result)).toEqual(['Czynsz']));
  expect(result.current.currentMonthData.expenses[0].date).toBe('2027-01-10');

  await act(async () => { result.current.addIncome('Premia', '900', false, '2026-12-31'); });
  expect(result.current.yearlySummary.income).toBe(0);

  await act(() => result.current.setSelectedMonth(-1));
  expect(result.current.year).toBe(2026);
  expect(names(result)).toEqual(['Czynsz', 'Prezenty']);
  expect(result.current.currentMonthData.incomes.map(i => i.name)).toEqual(['Premia']);
});
