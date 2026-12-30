type Variables = Record<string, string | undefined>;

const PUBLISHED_BRANCH = "main";
const REQUIRED = ["VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY"];

export function isPreviewBuild({
  CF_PAGES,
  CF_PAGES_BRANCH,
}: Variables): boolean {
  return Boolean(CF_PAGES) && CF_PAGES_BRANCH !== PUBLISHED_BRANCH;
}

export function requireSettings(variables: Variables): void {
  if (!variables.CF_PAGES || isPreviewBuild(variables)) return;
  const missing = REQUIRED.filter((name) => !variables[name]);
  if (missing.length === 0) return;
  throw new Error(
    `Nobody could sign in to this build. Set ${missing.join(" and ")} in Cloudflare Pages.`,
  );
}
