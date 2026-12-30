type Variables = Record<string, string | undefined>;

export function isPreviewBuild(_variables: Variables): boolean {
  throw new Error("not implemented");
}

export function requireSettings(_variables: Variables): void {
  throw new Error("not implemented");
}
