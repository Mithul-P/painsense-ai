import { createContext, useContext } from 'react'

/** The signed-in nurse's name. Empty when the backend runs without sign-in, or with sample patients. */
export const NurseContext = createContext('')

export const useNurse = () => useContext(NurseContext)
