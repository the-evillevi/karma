import type { ReactNode } from "react";

type EnvironmentProps = { preview: boolean; children: ReactNode };

export function Environment(_props: EnvironmentProps): ReactNode {
  throw new Error("not implemented");
}
