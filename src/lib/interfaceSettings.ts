export type WindowMinimizeBehavior = "taskbar" | "tray";
export type WindowCloseBehavior = "exit" | "tray";
export type GameLaunchBehavior = "none" | "minimize" | "tray";

export function readWindowMinimizeBehavior(): WindowMinimizeBehavior {
  try {
    return localStorage.getItem("aog-window-minimize-behavior") === "tray" ? "tray" : "taskbar";
  } catch (error) {
    console.warn(`Could not read the window minimize behavior: ${String(error)}`);
    return "taskbar";
  }
}

export function readWindowCloseBehavior(): WindowCloseBehavior {
  try {
    return localStorage.getItem("aog-window-close-behavior") === "tray" ? "tray" : "exit";
  } catch (error) {
    console.warn(`Could not read the window close behavior: ${String(error)}`);
    return "exit";
  }
}

export function readInterfaceNumber(
  key: string,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  try {
    const stored = localStorage.getItem(key);
    if (stored === null) return fallback;
    const value = Number(stored);
    return Number.isFinite(value) && value >= minimum && value <= maximum
      ? value
      : fallback;
  } catch (error) {
    console.warn(`Could not read ${key} from local storage: ${String(error)}`);
    return fallback;
  }
}

export function readGameLaunchBehavior(): GameLaunchBehavior {
  try {
    const value = localStorage.getItem("aog-game-launch-behavior");
    return value === "tray" ? "tray" : value === "minimize" ? "minimize" : "none";
  } catch (error) {
    console.warn(`Could not read the game launch behavior: ${String(error)}`);
    return "none";
  }
}

export function applyScrollSpeed(multiplier: number): () => void {
  if (multiplier === 1) return () => {};

  const handleWheel = (event: WheelEvent) => {
    if (event.ctrlKey || event.shiftKey || event.deltaY === 0 || !(event.target instanceof Element)) return;

    let element: HTMLElement | null = event.target instanceof HTMLElement
      ? event.target
      : event.target.parentElement;
    while (element && element !== document.body) {
      const { overflowY } = getComputedStyle(element);
      if (
        (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") &&
        element.scrollHeight > element.clientHeight
      ) {
        event.preventDefault();
        element.scrollTop += event.deltaY * multiplier;
        return;
      }
      element = element.parentElement;
    }
  };

  document.addEventListener("wheel", handleWheel, { passive: false });
  return () => document.removeEventListener("wheel", handleWheel);
}
