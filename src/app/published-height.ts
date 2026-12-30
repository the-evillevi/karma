import { useCallback, useRef } from "react";

export function usePublishedHeight(property: `--${string}`) {
  const observer = useRef<ResizeObserver | null>(null);
  return useCallback(
    (element: HTMLElement | null) => {
      const root = document.documentElement.style;
      observer.current?.disconnect();
      observer.current = null;
      if (!element) {
        root.removeProperty(property);
        return;
      }
      const publish = () =>
        root.setProperty(property, `${element.offsetHeight}px`);
      publish();
      observer.current = new ResizeObserver(publish);
      observer.current.observe(element);
    },
    [property],
  );
}
