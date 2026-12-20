import { createContext, useContext } from 'react'
export type Account = { id: number; name: string; profile: string; rights: number[]; temporary: boolean }
export const Access = createContext<{ account: Account; logout: () => void; change: () => void } | null>(null)
export const useSession = () => useContext(Access)
const map: Record<string, number> = {
  customers: 0,
  contacts: 0,
  technicians: 1,
  distributors: 1,
  agenda: 2,
  courses: 2,
  ingredients: 3,
  ingredientsIreks: 3,
  ingredientsStd: 3,
  recipes: 3,
  orders: 4,
  warehouse: 4,
  sales: 5,
  objectives: 5,
  work: 6,
  settings: 7,
}
export function useCan() {
  const session = useSession()
  return (key: string, bit = 1) => {
    if (!session || key === 'dashboard') return true
    if (key === 'summary') return [0, 2, 4, 5].every((i) => session.account.rights[i] & 1)
    return Boolean(session.account.rights[map[key] ?? 7] & bit)
  }
}
