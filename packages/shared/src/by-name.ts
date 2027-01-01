interface Named {
  employeeId: number;
  legalName: string;
}

/** Sorts employees by name in code-point order, the same on every host, then by id. */
export function byNameThenId(a: Named, b: Named): number {
  if (a.legalName !== b.legalName) return a.legalName < b.legalName ? -1 : 1;
  return a.employeeId - b.employeeId;
}
