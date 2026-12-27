import { createContext } from "react";

export const NetflixIdentification = createContext<{
  id: number;
  done: () => void;
} | null>(null);
