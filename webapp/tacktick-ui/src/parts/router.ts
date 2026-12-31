import { useCallback } from "react";
import { useNavigate as useRouterNavigate, type NavigateOptions } from "react-router";
import { atBase, useBase } from "../parts/base.ts";

/** Router navigation whose absolute paths stay below this Tacktick installation. */
export function useNavigate() {
  const base = useBase();
  const navigate = useRouterNavigate();
  return useCallback((path: string, options?: NavigateOptions) => navigate(atBase(base, path), options), [base, navigate]);
}

