import { useEffect } from "react";

export function useLeaveGuard(message: string) {
  useEffect(() => {
    if (!message) return;
    const unload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    const click = (event: MouseEvent) => {
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (!(event.target instanceof Element)) return;
      const link = event.target.closest("a");
      const returnButton = event.target.closest('button[aria-label="返回"]');
      if ((!link || link.target || link.href === location.href) && !returnButton) return;
      if (!window.confirm(message)) {
        event.preventDefault();
        event.stopPropagation();
      } else if (returnButton) {
        // The shell may use history.back() or replace a direct-entry route.
        window.removeEventListener("popstate", back, true);
      }
    };
    const here = location.href;
    const back = (event: PopStateEvent) => {
      if (location.href !== here && !window.confirm(message)) {
        event.stopImmediatePropagation();
        history.pushState(null, "", here);
      }
    };
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", click, true);
    window.addEventListener("popstate", back, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("click", click, true);
      window.removeEventListener("popstate", back, true);
    };
  }, [message]);
}
