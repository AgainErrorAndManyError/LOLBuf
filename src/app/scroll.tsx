import { createContext, useContext } from 'react';

/** Основная прокручиваемая область — нужна виртуальному списку матчей. */
export const ScrollContext = createContext<HTMLElement | null>(null);
export const useScrollElement = () => useContext(ScrollContext);
